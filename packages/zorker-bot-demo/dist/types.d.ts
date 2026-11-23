export type AgentId = 'chief-of-staff' | 'sales-outbound' | 'inbox-manager' | 'account-manager' | 'talent-scout' | 'expense-manager' | 'offsite-crew';
export type Agent = {
    id: AgentId;
    name: string;
    preview: string;
    timeLabel: string;
    ink: string;
    avatar: string;
    avatarShape?: string;
    avatarColor?: string;
    avatarUrl?: string;
    unread?: boolean;
    group?: AgentId[];
};
export type PendingBeat = {
    label: string | null;
    showLabel: boolean;
    /** Avatar state id supplied by the host (thinking/searching/reading/...). */
    state?: string;
};
export type ComputerStatus = 'action-needed' | 'handed-over' | 'working' | 'done';
export type ComputerEntry = {
    kind: 'computer';
    id: string;
    instruction: string;
    ask: string;
    status: ComputerStatus;
    screenKind: 'crm-portal';
    timestampMs?: number;
};
/** One reaction on a message: the emoji and who left it. */
export type MessageReaction = {
    emoji: string;
    by: string;
};
export type TranscriptAttachment = {
    name: string;
    kind: 'media' | 'file';
    audio?: true;
    meetingSpeech?: string | null;
    batchId?: string;
};
export type AgentMessageEntry = {
    kind: 'agent-message';
    id: string;
    content: string;
    timestampMs: number;
    replyTo?: string;
    author?: {
        id: string;
        name: string;
    };
    reactions?: MessageReaction[];
    attachment?: TranscriptAttachment;
};
export type UserMessageEntry = {
    kind: 'user-message';
    id: string;
    content: string;
    timestampMs: number;
    replyTo?: string;
    reactions?: MessageReaction[];
    attachment?: TranscriptAttachment;
};
export type SystemEntryData = {
    kind: 'system';
    id: string;
    event: {
        type: 'renamed';
        name: string;
    } | {
        type: 'received-context';
        sources: {
            name: string;
        }[];
    } | {
        type: 'created-routine';
        name: string;
        triggerDescription: string;
    } | {
        type: 'routine-changed';
        action: string;
        name: string;
    } | {
        type: 'channel-changed';
        action: 'connected' | 'disconnected';
        name: string;
    } | {
        type: 'memory-updated';
    } | {
        type: 'voice-call';
        durationMs: number;
        reason: 'hangup' | 'connection-lost' | 'timeout';
    } | {
        type: 'meeting';
        meetingId: string;
        title: string;
        durationMs: number;
        total: number;
    };
    timestampMs: number;
};
export type ActivityEntry = {
    kind: 'activity';
    id: string;
    timestampMs: number;
    activity: {
        label: string;
        detail?: string;
        tool?: string;
        status: 'running' | 'done' | 'failed';
    };
};
export type ConfirmationField = {
    id: string;
    label: string;
    kind: 'text' | 'textarea' | 'select';
    required?: boolean;
    options?: string[];
    placeholder?: string;
};
export type ConfirmationEntry = {
    kind: 'confirmation';
    id: string;
    timestampMs: number;
    author?: {
        id: string;
        name: string;
    };
    confirmation: {
        id: string;
        title: string;
        message?: string;
        options?: string[];
        inputKind?: 'confirm' | 'select' | 'input' | 'editor' | 'form' | 'vault-login' | 'computer-handoff';
        fields?: ConfirmationField[];
        placeholder?: string;
        vaultOrigin?: string;
        status: 'pending' | 'answered';
    };
};
export type TranscriptEntry = AgentMessageEntry | UserMessageEntry | ComputerEntry | SystemEntryData | ActivityEntry | ConfirmationEntry;
export type ScreenView = 'login' | 'portal';
export type ScriptedScreen = {
    view: ScreenView;
    emailChars: number;
    passwordChars: number;
    focus: 'email' | 'password' | null;
    isWorking: boolean;
};
export type ScreenOverlayState = {
    mode: 'takeover' | 'lightbox';
    origin: 'entry' | 'pane';
    instruction?: string;
};
export type CursorState = {
    x: number;
    y: number;
    duration: number;
    visible: boolean;
};
//# sourceMappingURL=types.d.ts.map