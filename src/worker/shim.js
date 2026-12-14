// Siapkan lingkungan worker sebelum GramJS dimuat.
// GramJS mendeteksi "browser" lewat `window`; di Web Worker kita arahkan ke global worker
// (punya WebSocket, location, addEventListener online/offline).
import { Buffer } from 'buffer';
import process from 'process';

if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
if (typeof globalThis.global === 'undefined') globalThis.global = globalThis;
if (typeof globalThis.Buffer === 'undefined') globalThis.Buffer = Buffer;
if (typeof globalThis.process === 'undefined') globalThis.process = process;
