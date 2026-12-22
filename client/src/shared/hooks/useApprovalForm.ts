import {FieldType, PRODUCTION_ENVIRONMENT, toEnvironmentName} from '@/shared/constants';
import {ResponseError} from '@/shared/middleware/platform/workflow/execution';
import {SignInRequiredError, useResumeJobMutation} from '@/shared/mutations/platform/resumeJobs.mutations';
import {useGetApprovalFormQuery} from '@/shared/queries/platform/approvalForms.queries';
import {useAuthenticationStore} from '@/shared/stores/useAuthenticationStore';
import {useEffect, useMemo, useState} from 'react';
import {useForm} from 'react-hook-form';
import {useShallow} from 'zustand/react/shallow';

interface ApprovalFormInputI {
    fieldLabel?: string;
    fieldName?: string;
    fieldType?: number;
    required?: boolean;
}

export const toSubmittedValues = (
    inputs: ApprovalFormInputI[] | undefined,
    values: Record<string, unknown>
): Record<string, unknown> => {
    const submittedValues = {...values};

    (inputs || []).forEach((input) => {
        const {fieldName, fieldType} = input;

        if (!fieldName || fieldType !== FieldType.NUMBER_INPUT) {
            return;
        }

        const value = submittedValues[fieldName];

        if (typeof value !== 'string') {
            return;
        }

        const trimmedValue = value.trim();

        if (trimmedValue === '') {
            delete submittedValues[fieldName];

            return;
        }

        const numberValue = Number(trimmedValue);

        if (!Number.isNaN(numberValue)) {
            submittedValues[fieldName] = numberValue;
        }
    });

    return submittedValues;
};

const FORM_REQUEST_KIND = 'FORM';

const ANSWER_REQUEST_KINDS = new Set(['QUESTION', FORM_REQUEST_KIND]);

export const isFormRequest = (requestKind: string | undefined): boolean => requestKind === FORM_REQUEST_KIND;

export const isAnswerRequest = (requestKind: string | undefined): boolean =>
    requestKind !== undefined && ANSWER_REQUEST_KINDS.has(requestKind);

const toDefaultTitle = (requestKind: string | undefined): string => {
    if (isFormRequest(requestKind)) {
        return 'Form';
    }

    return isAnswerRequest(requestKind) ? 'Question' : 'Approval Request';
};

export const NO_ANSWER_MESSAGE = 'Answer at least one question.';

export const findMissingRequiredField = (
    inputs: ApprovalFormInputI[] | undefined,
    answerValues: Record<string, unknown>
): string | undefined => {
    const missingInput = (inputs || []).find((input) => {
        const {fieldName, fieldType, required} = input;

        if (!required || !fieldName || fieldType === FieldType.CUSTOM_HTML) {
            return false;
        }

        const value = answerValues[fieldName];

        return value === undefined || value === null || value === false;
    });

    return missingInput ? missingInput.fieldLabel || missingInput.fieldName : undefined;
};

export const toAnswerValues = (values: Record<string, unknown>): Record<string, unknown> => {
    const answerValues: Record<string, unknown> = {};

    Object.entries(values).forEach(([fieldName, value]) => {
        if (typeof value === 'string') {
            const trimmedValue = value.trim();

            if (trimmedValue !== '') {
                answerValues[fieldName] = trimmedValue;
            }

            return;
        }

        if (Array.isArray(value)) {
            if (value.length > 0) {
                answerValues[fieldName] = value;
            }

            return;
        }

        if (value !== undefined && value !== null) {
            answerValues[fieldName] = value;
        }
    });

    return answerValues;
};

export type AccessProblemType = 'NOT_ALLOWED' | 'SIGN_IN_REQUIRED';

const getAccessProblem = (
    loadError: Error | null,
    submitError: Error | null,
    authenticated: boolean
): AccessProblemType | null => {
    const loadStatus = loadError instanceof ResponseError ? loadError.response.status : undefined;

    if (loadStatus === 403) {
        return 'NOT_ALLOWED';
    }

    if (loadStatus === 401 || submitError instanceof SignInRequiredError) {
        return authenticated ? 'NOT_ALLOWED' : 'SIGN_IN_REQUIRED';
    }

    return null;
};

interface UseApprovalFormOptionsI {
    inChat?: boolean;

    onSubmitted?: (approved?: boolean) => void;

    submitOverride?: (data: Record<string, unknown>, approved: boolean) => Promise<void>;
}

export default function useApprovalForm(id: string | undefined, options?: UseApprovalFormOptionsI) {
    const [answerError, setAnswerError] = useState<string | null>(null);
    const [approved, setApproved] = useState<boolean | null>(null);
    const [overrideError, setOverrideError] = useState<string | null>(null);
    const [overrideSubmitted, setOverrideSubmitted] = useState(false);
    const [overrideSubmitting, setOverrideSubmitting] = useState(false);

    const {authenticated, clearAuthentication} = useAuthenticationStore(
        useShallow((state) => ({
            authenticated: state.authenticated,
            clearAuthentication: state.clearAuthentication,
        }))
    );

    const {data: definition, error, isLoading: loading} = useGetApprovalFormQuery(id ?? '');

    const resumeJobMutation = useResumeJobMutation();

    const form = useForm<Record<string, unknown>>({
        defaultValues: {},
        mode: 'onSubmit',
    });

    const accessProblem = getAccessProblem(error, resumeJobMutation.error, authenticated);
    const answering = isAnswerRequest(definition?.requestKind);
    const signedInAddress = definition?.respondentsRestricted && !options?.inChat ? {signedIn: true} : {};

    const uiDefinition = useMemo(() => {
        if (!definition) {
            return null;
        }

        const {environmentId, formDescription, formTitle, inputs, requestKind} = definition;

        return {
            description: formDescription || '',
            environmentId: environmentId ?? null,
            environmentName: environmentId == null ? null : toEnvironmentName(environmentId ?? PRODUCTION_ENVIRONMENT),
            inputs: inputs || [],
            title: formTitle || toDefaultTitle(requestKind),
        };
    }, [definition]);

    const handleResumeError = (resumeError: unknown) => {
        if (resumeError instanceof SignInRequiredError) {
            clearAuthentication();
        }
    };

    const handleSubmit = async (values: Record<string, unknown>, approveValue?: boolean) => {
        if (!id) {
            return;
        }

        const submittedValues = toSubmittedValues(definition?.inputs, values);

        if (answering) {
            const answerValues = toAnswerValues(submittedValues);

            if (isFormRequest(definition?.requestKind)) {
                const missingField = findMissingRequiredField(definition?.inputs, answerValues);

                if (missingField) {
                    setAnswerError(`${missingField} is required.`);

                    return;
                }
            } else if (Object.keys(answerValues).length === 0) {
                setAnswerError(NO_ANSWER_MESSAGE);

                return;
            }

            setAnswerError(null);

            try {
                await resumeJobMutation.mutateAsync({data: answerValues, id, ...signedInAddress});

                options?.onSubmitted?.();
            } catch (resumeError) {
                // error surfaced via resumeJobMutation.error
                handleResumeError(resumeError);
            }

            return;
        }

        if (approveValue === undefined) {
            return;
        }

        if (options?.submitOverride) {
            setOverrideSubmitting(true);
            setOverrideError(null);

            try {
                await options.submitOverride(submittedValues, approveValue);

                setApproved(approveValue);
                setOverrideSubmitted(true);

                options?.onSubmitted?.(approveValue);
            } catch (submitError) {
                setOverrideError(submitError instanceof Error ? submitError.message : 'Failed to submit the approval.');
            } finally {
                setOverrideSubmitting(false);
            }

            return;
        }

        try {
            await resumeJobMutation.mutateAsync({
                approved: approveValue,
                data: submittedValues,
                id,
                ...signedInAddress,
            });

            setApproved(approveValue ?? null);

            options?.onSubmitted?.(approveValue);
        } catch (resumeError) {
            // error surfaced via resumeJobMutation.error
            handleResumeError(resumeError);
        }
    };

    const usesOverride = !!options?.submitOverride && !answering;

    useEffect(() => {
        if (definition?.inputs) {
            const defaultValues: Record<string, unknown> = {};

            definition.inputs.forEach((input) => {
                if (input.fieldType === FieldType.CUSTOM_HTML || !input.fieldName) {
                    return;
                }

                if (input.defaultValue !== undefined) {
                    if (input.fieldType === FieldType.CHECKBOX) {
                        defaultValues[input.fieldName] = !!input.defaultValue;
                    } else {
                        defaultValues[input.fieldName] = input.defaultValue;
                    }
                }
            });

            form.reset(defaultValues);
        }
    }, [definition, form]);

    return {
        accessProblem,
        answering,
        approved,
        definition,
        error,
        form,
        formRequest: isFormRequest(definition?.requestKind),
        handleSubmit,
        loading,
        submitError: usesOverride ? overrideError : (answerError ?? resumeJobMutation.error?.message ?? null),
        submitted: usesOverride ? overrideSubmitted : resumeJobMutation.isSuccess,
        submitting: usesOverride ? overrideSubmitting : resumeJobMutation.isPending,
        uiDefinition,
    };
}
