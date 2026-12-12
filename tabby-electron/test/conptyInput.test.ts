import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { WIN32_INPUT_CTRL_J, isBundledConPTY, translateBundledConPTYInput } from '../../app/lib/conptyInput.ts'

describe('translateBundledConPTYInput', () => {
    it('sends a typed Ctrl+J (a lone LF) as a win32-input-mode key press and release', () => {
        assert.equal(
            translateBundledConPTYInput(Buffer.from('\n')).toString('binary'),
            '\x1b[74;36;10;1;8;1_\x1b[74;36;10;0;8;1_',
        )
        assert.equal(translateBundledConPTYInput(Buffer.from('\n')), WIN32_INPUT_CTRL_J)
    })

    it('leaves Enter, other keys and multi-byte input alone', () => {
        for (const input of ['\r', 'j', '\n\n', 'a\nb', '\x1b\r', '\x1b[A', 'あ', '']) {
            const data = Buffer.from(input)
            assert.equal(translateBundledConPTYInput(data), data, JSON.stringify(input))
        }
    })
})

describe('isBundledConPTY', () => {
    it('is true only for node-pty spawn options that pick the bundled ConPTY on Windows', () => {
        assert.equal(isBundledConPTY('win32', { useConptyDll: true }), true)
        assert.equal(isBundledConPTY('win32', { useConpty: true, useConptyDll: true }), true)
    })

    it('is false for the built-in ConPTY, winpty, other platforms and missing options', () => {
        assert.equal(isBundledConPTY('win32', { useConptyDll: false }), false)
        assert.equal(isBundledConPTY('win32', {}), false)
        assert.equal(isBundledConPTY('win32', undefined), false)
        assert.equal(isBundledConPTY('win32', { useConpty: false, useConptyDll: true }), false)
        assert.equal(isBundledConPTY('linux', { useConptyDll: true }), false)
        assert.equal(isBundledConPTY('darwin', { useConptyDll: true }), false)
    })
})
