/** Names of the messages between the window and the main process; the sandboxed preload loads this alone. */
export const IPC = {
  getStatus: 'hangar:get-status',
  status: 'hangar:status',
  send: 'hangar:send',
  look: 'hangar:look',
  repos: 'hangar:repos',
} as const;
