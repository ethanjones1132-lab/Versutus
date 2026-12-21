export type TerminalMode = 'shell' | 'files' | 'rpc' | 'agent';

export const TERMINAL_MODES: { id: TerminalMode; label: string }[] = [
  { id: 'shell', label: 'Shell' },
  { id: 'files', label: 'Files' },
  { id: 'rpc', label: 'Commands' },
  { id: 'agent', label: 'Agent' },
];