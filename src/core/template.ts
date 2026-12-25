/** What to start from, shown when a repository has no hangar.json. */
export const MANIFEST_TEMPLATE = `${JSON.stringify(
  {
    schema: 1,
    id: 'my-app',
    name: 'My app',
    description: 'What it does, in one sentence.',
    asset: 'my-app-*-win-x64.zip',
    run: {
      command: 'node/node.exe',
      args: ['server/main.js', '--port', '{port}'],
      env: { DATA_DIR: '{data}' },
      port: 4500,
      ready: { health: '/health' },
    },
    needs: [],
  },
  null,
  2,
)}\n`;
