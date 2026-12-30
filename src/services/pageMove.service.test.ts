import { beforeEach, describe, expect, it, vi } from 'vitest';
import { copyDeclinedPage, requestMove } from './pageMove.service';

const rpc = vi.hoisted(() => vi.fn());
const keepPrivateCopy = vi.hoisted(() => vi.fn());
vi.mock('@/core/auth/supabase', () => ({ isAuthConfigured: true, supabase: { rpc } }));
vi.mock('./memberTrash.service', () => ({ keepPrivateCopy }));

beforeEach(() => {
  rpc.mockReset();
  keepPrivateCopy.mockReset();
});

describe('page moves', () => {
  it('reports a server that cannot be reached as offline', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'down' } });
    expect(await requestMove('n1', 'to')).toBe('offline');
  });

  it('copies a declined page once the claim is won', async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    keepPrivateCopy.mockResolvedValue({ id: 'copy', missingImages: 0 });
    expect(await copyDeclinedPage('note-1', 'n1')).toBe('copy');
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('makes no copy when another device has the claim', async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    expect(await copyDeclinedPage('note-1', 'n1')).toBeNull();
    expect(keepPrivateCopy).not.toHaveBeenCalled();
  });

  it('hands the claim back when the copy fails', async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    keepPrivateCopy.mockRejectedValue(new Error('no page here'));
    expect(await copyDeclinedPage('note-1', 'n1')).toBeNull();
    expect(rpc).toHaveBeenLastCalledWith('claim_move_copy', { notification: 'note-1', take: false });
  });
});
