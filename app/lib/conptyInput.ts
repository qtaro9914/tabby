/**
 * Ctrl+J as a win32-input-mode key record: VK_J (74), scan code 0x24 (36), char LF (10),
 * key down then key up, LEFT_CTRL_PRESSED (8), repeat count 1.
 */
export const WIN32_INPUT_CTRL_J = Buffer.from('\x1b[74;36;10;1;8;1_\x1b[74;36;10;0;8;1_', 'binary')

/**
 * Whether node-pty spawns this PTY on its bundled ConPTY (OpenConsole) rather than the
 * one built into Windows. `options` are the ones passed to node-pty's spawn().
 */
export function isBundledConPTY (platform: string, options?: { useConpty?: boolean, useConptyDll?: boolean }): boolean {
    return platform === 'win32' && options?.useConpty !== false && !!options?.useConptyDll
}

/**
 * xterm.js sends Ctrl+J as a bare LF. node-pty's bundled ConPTY (OpenConsole 1.25+) speaks the
 * kitty keyboard protocol, and once an app enables it, ConPTY turns that LF into Ctrl+Enter
 * (`CSI 13;5u`), so Ctrl+J bindings such as "insert newline" in Codex CLI or Claude Code
 * never fire (Eugeny/tabby#11912, #11695).
 *
 * A win32-input-mode key record names the key itself, and ConPTY encodes it right in every
 * mode: LF for ordinary apps, `CSI 106;5u` under the kitty protocol, Ctrl+J for console apps.
 * Only a lone LF is a keystroke: anything longer is pasted or scripted input and stays as is.
 */
export function translateBundledConPTYInput (data: Buffer): Buffer {
    return data.length === 1 && data[0] === 0x0a ? WIN32_INPUT_CTRL_J : data
}
