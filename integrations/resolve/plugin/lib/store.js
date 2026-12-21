'use strict';

// What the panel remembers between launches: the server, the email, and the
// refresh token. The token is encrypted with the OS keychain when the caller
// supplies a cipher (Electron's safeStorage); the file is owner-only either way.

const fs = require('fs');
const path = require('path');

class SettingsStore {
  /**
   * @param {string} dir where settings.json lives
   * @param {{encrypt: (s: string) => Buffer, decrypt: (b: Buffer) => string}|null} [cipher]
   */
  constructor(dir, cipher = null) {
    this.file = path.join(dir, 'settings.json');
    this.cipher = cipher;
  }

  _read() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (err) {
      return {};
    }
  }

  _write(data) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  /** `{serverUrl, apiBase, email}`, each possibly undefined. */
  getAccount() {
    const { serverUrl, apiBase, email } = this._read();
    return { serverUrl, apiBase, email };
  }

  setAccount({ serverUrl, apiBase, email }) {
    this._write({ ...this._read(), serverUrl, apiBase, email });
  }

  getRefreshToken() {
    const { refreshToken } = this._read();
    if (!refreshToken) return null;
    try {
      if (refreshToken.enc) {
        if (!this.cipher) return null;
        return this.cipher.decrypt(Buffer.from(refreshToken.enc, 'base64'));
      }
      return refreshToken.plain || null;
    } catch (err) {
      // A token the keychain can no longer open is a signed-out panel.
      return null;
    }
  }

  /** The asset version a Resolve timeline was last synced with, or null. */
  getLink(timelineId) {
    const { links } = this._read();
    return (timelineId && links && links[timelineId]) || null;
  }

  setLink(timelineId, link) {
    if (!timelineId) return;
    const data = this._read();
    data.links = { ...(data.links || {}), [timelineId]: link };
    this._write(data);
  }

  setRefreshToken(token) {
    const data = this._read();
    if (!token) {
      delete data.refreshToken;
    } else if (this.cipher) {
      data.refreshToken = { enc: this.cipher.encrypt(token).toString('base64') };
    } else {
      data.refreshToken = { plain: token };
    }
    this._write(data);
  }
}

module.exports = { SettingsStore };
