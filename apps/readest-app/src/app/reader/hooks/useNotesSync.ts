/**
 * Readest Cloud note sync was removed; local annotation/bookmark saving stays
 * in the annotation editor and `bookDataStore`. WebDAV progress + note sync
 * runs through `useFileSync`, so this hook is retained only so reader
 * components that call it keep compiling.
 */
export const useNotesSync = (_bookKey: string) => {};
