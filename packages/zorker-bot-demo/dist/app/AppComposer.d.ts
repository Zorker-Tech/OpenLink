import { type ReactNode } from 'react';
export type AppComposerProps = {
    displayName: string;
    disabled: boolean;
    showRoutine?: boolean;
    showVoice?: boolean;
    voiceControl?: ReactNode;
    status?: ReactNode;
    reply?: {
        excerpt: string;
        onJump: () => void;
        onCancel: () => void;
    };
    replyPlaceholder?: string;
    groupMembers?: readonly {
        id: string;
        name: string;
    }[];
    value: string;
    onChange: (value: string) => void;
    onSend: () => void;
    onCreateRoutine?: () => void;
    attachments?: {
        names: string[];
        pickLabel: string;
        removeLabel: (name: string) => string;
        onAdd: (files: File[]) => void;
        onRemove: (index: number) => void;
    };
};
export declare function AppComposer({ displayName, disabled, showRoutine, showVoice, voiceControl, status, reply, replyPlaceholder, groupMembers, value, onChange, onSend, onCreateRoutine, attachments, }: AppComposerProps): import("react").JSX.Element;
//# sourceMappingURL=AppComposer.d.ts.map