import type { TranscriptEntry } from '../types';
export type SystemEntryProps = {
    entry: Extract<TranscriptEntry, {
        kind: 'system';
    }>;
    assetBase: string;
    locale?: string | undefined;
};
export declare function SystemEntry({ entry, assetBase, locale }: SystemEntryProps): import("react").JSX.Element;
//# sourceMappingURL=SystemEntry.d.ts.map