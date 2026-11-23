import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from 'react';
import { ClockIcon } from './icons';
import { SystemAgentPill } from './SystemAgentPill';
export function SystemEntry({ entry, assetBase, locale, onSummarizeMeeting }) {
    const [summary, setSummary] = useState('idle');
    if (entry.event.type === 'meeting') {
        const { title, meetingId, durationMs, total } = entry.event;
        const seconds = Math.floor(durationMs / 1_000);
        const duration = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
        const chinese = locale?.startsWith('zh');
        return _jsxs("div", { className: "zbd-system-line", children: [_jsx("span", { children: title }), _jsxs("span", { className: "zbd-system-inline", children: [total, chinese ? ' 段' : total === 1 ? ' part' : ' parts', " \u00B7 ", duration] }), onSummarizeMeeting ? _jsx("button", { type: "button", className: "zbd-meeting-summary", disabled: summary === 'waiting' || summary === 'queued', onClick: () => {
                        setSummary('waiting');
                        void onSummarizeMeeting(meetingId).then(() => setSummary('queued'), () => setSummary('failed'));
                    }, children: summary === 'waiting' ? (chinese ? '正在请求…' : 'Requesting…') :
                        summary === 'queued' ? (chinese ? '纪要已排队' : 'Summary queued') :
                            summary === 'failed' ? (chinese ? '重试生成纪要' : 'Retry summary') :
                                chinese ? '生成纪要' : 'Summarize meeting' }) : null] });
    }
    if (entry.event.type === 'voice-call') {
        const elapsed = Math.floor(entry.event.durationMs / 1000);
        const duration = Math.floor(elapsed / 60) + ':' + String(elapsed % 60).padStart(2, '0');
        const chinese = locale?.startsWith('zh');
        const label = entry.event.reason === 'connection-lost' ? (chinese ? '语音通话已断开' : 'Voice call disconnected') :
            entry.event.reason === 'timeout' ? (chinese ? '语音通话已超时' : 'Voice call timed out') :
                chinese ? '语音通话已结束' : 'Voice call ended';
        return _jsxs("div", { className: "zbd-system-line", children: [_jsx("span", { children: label }), _jsx("span", { className: "zbd-system-inline", children: duration })] });
    }
    if (entry.event.type === 'renamed') {
        return _jsxs("div", { className: "zbd-system-line", children: ["Renamed to ", entry.event.name] });
    }
    if (entry.event.type === 'received-context') {
        return (_jsxs("div", { className: "zbd-system-line", children: [_jsx("span", { children: "Messages from" }), entry.event.sources.map((source, index) => (_jsxs("span", { className: "zbd-system-inline", children: [index > 0 ? _jsx("span", { children: "and" }) : null, _jsx(SystemAgentPill, { assetBase: assetBase, name: source.name })] }, source.name)))] }));
    }
    if (entry.event.type === 'created-routine') {
        return (_jsxs("div", { className: "zbd-system-line", children: [_jsx("span", { children: "Created routine" }), _jsxs("span", { className: "zbd-system-routine", children: [_jsx(ClockIcon, { size: 15 }), _jsx("span", { children: entry.event.name })] })] }));
    }
    if (entry.event.type === 'routine-changed') {
        return (_jsxs("div", { className: "zbd-system-line", children: [_jsx("span", { children: entry.event.action }), _jsxs("span", { className: "zbd-system-routine", children: [_jsx(ClockIcon, { size: 15 }), _jsx("span", { children: entry.event.name })] })] }));
    }
    if (entry.event.type === 'channel-changed') {
        return (_jsxs("div", { className: "zbd-system-line", children: [entry.event.action === 'connected' ? 'Connected to' : 'Disconnected from', " ", entry.event.name] }));
    }
    return _jsx("div", { className: "zbd-system-line", children: "Memory updated" });
}
