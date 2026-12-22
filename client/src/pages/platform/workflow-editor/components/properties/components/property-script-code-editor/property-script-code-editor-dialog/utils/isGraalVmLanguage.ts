const GRAALVM_LANGUAGES = ['javascript', 'python'];

export const isGraalVmLanguage = (language: string): boolean => GRAALVM_LANGUAGES.includes(language.toLowerCase());
