import {describe, expect, it} from 'vitest';

import {toApprovalRequestData} from '../workflowApproval';

describe('toApprovalRequestData', () => {
    it('keeps the request kind of a question or a form', () => {
        expect(toApprovalRequestData({requestKind: 'QUESTION', resumeId: 'abc123'})?.requestKind).toBe('QUESTION');
        expect(toApprovalRequestData({requestKind: 'FORM', resumeId: 'abc123'})?.requestKind).toBe('FORM');
    });

    it('leaves the request kind unset for an approval', () => {
        expect(toApprovalRequestData({resumeId: 'abc123'})?.requestKind).toBeUndefined();
        expect(toApprovalRequestData({requestKind: 7, resumeId: 'abc123'})?.requestKind).toBeUndefined();
    });

    it('still refuses a request without a resume id', () => {
        expect(toApprovalRequestData({requestKind: 'FORM'})).toBeNull();
    });
});
