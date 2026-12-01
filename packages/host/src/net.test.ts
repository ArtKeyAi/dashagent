import { expect, it } from 'vitest';
import { isLocalAddress } from './net';

it('knows the local and private address ranges', () => {
  for (const address of ['127.0.0.1', '0.0.0.0', '10.1.2.3', '172.20.0.1', '192.168.1.10', '169.254.169.254', '100.64.0.1', '::1', '::', 'fe80::1', 'fd12:3456::1', '::ffff:10.0.0.1', '::ffff:7f00:1']) {
    expect(isLocalAddress(address), address).toBe(true);
  }
  for (const address of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '::ffff:8.8.8.8']) expect(isLocalAddress(address), address).toBe(false);
});
