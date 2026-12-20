const { app, BrowserWindow } = require('electron');
const { mkdir, writeFile } = require('node:fs/promises');
const { resolve } = require('node:path');

const root = resolve(__dirname, '..');
app.on('ready', async () => {
  try {
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
    await win.loadFile(resolve(root, 'assets/icon-preview.html'));
    await mkdir(resolve(root, 'assets/icon'), { recursive: true });
    const sizes = [16, 24, 32, 48, 64, 128, 192, 256, 512, 1024];
    const pngs = [];
    for (const size of sizes) {
      const data = await win.webContents.executeJavaScript(`window.renderIcon(${size})`);
      const png = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
      await writeFile(resolve(root, `assets/icon/dolphin-${size}.png`), png);
      if (size <= 256) pngs.push({ size, png });
    }
    win.destroy();
    const header = Buffer.alloc(6 + pngs.length * 16);
    header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
    let offset = header.length;
    pngs.forEach(({ size, png }, index) => {
      const at = 6 + index * 16;
      header[at] = size === 256 ? 0 : size;
      header[at + 1] = size === 256 ? 0 : size;
      header[at + 2] = 0; header[at + 3] = 0;
      header.writeUInt16LE(1, at + 4); header.writeUInt16LE(32, at + 6);
      header.writeUInt32LE(png.length, at + 8); header.writeUInt32LE(offset, at + 12);
      offset += png.length;
    });
    await writeFile(resolve(root, 'assets/dolphin.ico'), Buffer.concat([header, ...pngs.map(entry => entry.png)]));
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    app.exit(process.exitCode || 0);
  }
});
