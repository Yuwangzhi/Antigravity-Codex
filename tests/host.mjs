import { chromium } from 'playwright-core';

// The panel receives fixture data only. No MCP server, user profile or network.
export async function openPanel({ html, pane = true, data, width = 900, height = 780, dark = false }) {
  const browser = await chromium.launch({
    channel: 'msedge', headless: true,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'],
  });
  try {
    const messages = [], errors = [];
    const page = await browser.newPage({
      viewport: { width, height }, locale: 'zh-CN', colorScheme: dark ? 'dark' : 'light',
      offline: true, serviceWorkers: 'block',
    });
    page.on('pageerror', error => errors.push(error.stack || error.message));
    await page.exposeFunction('recordMessage', text => { messages.push(text); });
    await page.goto('data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><style>
      html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block}
    </style><iframe name="panel" sandbox="allow-scripts"></iframe>`));
    await page.evaluate(({ html, pane, data, dark }) => {
      const iframe = document.querySelector('iframe');
      const send = body => iframe.contentWindow.postMessage({ jsonrpc: '2.0', ...body }, '*');
      const result = () => ({ content: [], structuredContent: data });
      window.updatePanel = next => {
        data = next;
        send({ method: 'ui/notifications/tool-result', params: result() });
      };
      window.addEventListener('message', async event => {
        if (event.source !== iframe.contentWindow || event.data?.jsonrpc !== '2.0') return;
        const { id, method, params } = event.data;
        const reply = result => send({ id, result });
        if (method === 'ui/notifications/initialized') {
          send({ method: 'ui/notifications/tool-input', params: { arguments: {} } });
          window.updatePanel(data);
          window.panelReady = true;
          return;
        }
        if (id == null || !method) return; // Ignore size notifications and replies.
        switch (method) {
          case 'ui/initialize':
            return reply({
              protocolVersion: params.protocolVersion,
              hostInfo: { name: 'Test host', version: '1.0.0' },
              hostCapabilities: { serverTools: {}, ...(pane ? { message: { text: {} } } : {}) },
              hostContext: {
                theme: dark ? 'dark' : 'light', platform: 'desktop', locale: 'zh-CN',
                containerDimensions: { width: innerWidth, height: innerHeight },
              },
            });
          case 'tools/call':
            return reply(result());
          case 'ui/message': {
            if (!pane || params.role !== 'user') return reply({ isError: true });
            const texts = params.content.filter(b => b.type === 'text').map(b => b.text);
            await window.recordMessage(texts.join('\n'));
            return reply({ isError: false });
          }
          case 'ping':
            return reply({});
          default:
            send({ id, error: { code: -32601, message: 'Unsupported method: ' + method } });
        }
      });
      iframe.srcdoc = html;
    }, { html, pane, data, dark });
    await page.waitForFunction(() => window.panelReady, null, { timeout: 10000 })
      .catch(error => { throw new Error(['Panel handshake failed', ...errors, error.message].join('\n')); });
    const frame = page.frame({ name: 'panel' });
    const painted = () => frame.evaluate(() => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await painted();
    async function update(newData) {
      await page.evaluate(next => window.updatePanel(next), newData);
      await painted();
    }
    return { browser, page, frame, messages, errors, update };
  } catch (error) {
    await browser.close();
    throw error;
  }
}
