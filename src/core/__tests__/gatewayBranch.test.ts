import { describe, expect, it } from 'vitest';

import {
  branchMutateParams,
  branchRefusalText,
  branchReceipt,
  refusalFences,
  refusalReason,
  refusalStopsBranching,
  NO_ROW_TO_COPY,
  snapshotFences,
} from '../gatewayBranch';

// Wire facts from hermes-agent v1.0.0 (tag v1.0.0, 2e0157d), read, not run:
// tui_gateway/contracts/canonical.py:86-111, gateway/session_mutations.py:153-160,
// persistence/authority/runtime.py:361-372, persistence/sqlite/authority/_mutation.py:34-115,
// persistence/sqlite/authority/_mutation_publish.py:60-155, gateway/session_controls.py:26-44 and 1007-1028.

describe('branchMutateParams', () => {
  it('builds the closed key set Hermes accepts, with both fences and the row to copy through', () => {
    expect(branchMutateParams('local-abc', 'pg-branch-1', { revision: 7, generation: 3 }, 42)).toEqual({
      session_id: 'local-abc',
      request_id: 'pg-branch-1',
      expected_revision: 7,
      expected_generation: 3,
      operation: 'branch',
      payload: { through_message_id: 42 },
    });
  });

  it('sends no title (Hermes names an untitled branch after its parent) and no profile key', () => {
    const p = branchMutateParams('s', 'r', { revision: 0, generation: 0 }, 1)!;
    expect(Object.keys(p).sort()).toEqual(['expected_generation', 'expected_revision', 'operation', 'payload', 'request_id', 'session_id']);
    expect(Object.keys(p.payload as object)).toEqual(['through_message_id']);
  });

  it('refuses a row id Hermes would refuse (not a positive integer) rather than sending it', () => {
    for (const bad of [0, -1, 1.5, Number.NaN, null]) {
      expect(branchMutateParams('s', 'r', { revision: 1, generation: 1 }, bad as number)).toBeNull();
    }
  });

  it('refuses fences that are not whole numbers of zero or more', () => {
    expect(branchMutateParams('s', 'r', { revision: -1, generation: 1 }, 5)).toBeNull();
    expect(branchMutateParams('s', 'r', { revision: 1, generation: 0.5 }, 5)).toBeNull();
  });
});

describe('snapshotFences', () => {
  it('reads revision and execution_generation from a gateway resume snapshot', () => {
    expect(snapshotFences({ session_id: 's', revision: 9, execution_generation: 2 })).toEqual({ revision: 9, generation: 2 });
  });
  it('is null when either is missing (a legacy dashboard, or an owner that did not say)', () => {
    expect(snapshotFences({ session_id: 's', execution_generation: 2 })).toBeNull();
    expect(snapshotFences({ session_id: 's', revision: 9 })).toBeNull();
    expect(snapshotFences(null)).toBeNull();
  });
});

describe('refusalFences', () => {
  it('takes the fresh fences that ride on a stale-fence refusal', () => {
    expect(refusalFences({ reason: 'revision_conflict', revision: 11, execution_generation: 3 })).toEqual({ revision: 11, generation: 3 });
    expect(refusalFences({ reason: 'stale_generation', revision: 11, execution_generation: 4 })).toEqual({ revision: 11, generation: 4 });
  });
  it('is null for any other refusal, or when the fences are not on it', () => {
    expect(refusalFences({ reason: 'session_busy', revision: 11, execution_generation: 3 })).toBeNull();
    expect(refusalFences({ reason: 'revision_conflict' })).toBeNull();
    expect(refusalFences({ reason: 'revision_conflict', revision: '11', execution_generation: 3 })).toBeNull();
    expect(refusalFences(undefined)).toBeNull();
  });
});

describe('refusalReason', () => {
  it('prefers data.reason and falls back to the message, which Hermes sets to the same code', () => {
    expect(refusalReason({ reason: 'session_busy' }, 'whatever')).toBe('session_busy');
    expect(refusalReason(undefined, 'not_found')).toBe('not_found');
  });
});

describe('branchReceipt', () => {
  it('reads the new chat from branched_session_id', () => {
    expect(
      branchReceipt({ session_id: 'p', operation: 'branch', revision: 8, execution_generation: 3, branched_session_id: 'local-child', copied_messages: 6 }),
    ).toBe('local-child');
  });
  it('is null without one, or for another operation', () => {
    expect(branchReceipt({ session_id: 'p', operation: 'branch', revision: 8 })).toBeNull();
    expect(branchReceipt({ session_id: 'p', operation: 'rename', branched_session_id: 'x' })).toBeNull();
    expect(branchReceipt('nope')).toBeNull();
  });
});

describe('branchRefusalText', () => {
  it('says what failed, why and what to do for each refusal Hermes can give a branch', () => {
    expect(branchRefusalText('session_busy')).toMatch(/working in this chat.*finishes/);
    expect(branchRefusalText('invalid_params')).toMatch(/compressed|changed/);
    expect(branchRefusalText('invalid_params')).toMatch(/Pull down/);
    expect(branchRefusalText('permission_denied')).toMatch(/permission.*another sign-in/);
    expect(branchRefusalText('unknown_execution')).toMatch(/restarted.*hermes sessions discard/);
    expect(branchRefusalText('runtime_draining')).toMatch(/restarting.*in a moment/);
    expect(branchRefusalText('runtime_coordination_required')).toMatch(/messaging app/);
    expect(branchRefusalText('not_found')).toMatch(/no longer has this chat/);
    expect(branchRefusalText('revision_conflict')).toMatch(/changed on the gateway/);
    expect(branchRefusalText('unknown_method')).toMatch(/can’t branch chats/);
    expect(branchRefusalText('something_new')).toMatch(/didn’t make the new chat/);
  });
});

describe('refusalStopsBranching', () => {
  it('hides Branch for the chat only on refusals that a later try would get again', () => {
    expect(refusalStopsBranching('permission_denied')).toBe(true);
    expect(refusalStopsBranching('runtime_coordination_required')).toBe(true);
    expect(refusalStopsBranching('unknown_method')).toBe(true);
    for (const passing of ['unknown_execution', 'runtime_draining', 'session_busy', 'invalid_params', 'revision_conflict', 'stale_generation', 'not_found', 'storage_unavailable']) {
      expect(refusalStopsBranching(passing)).toBe(false);
    }
  });
});

describe('NO_ROW_TO_COPY', () => {
  it('says the part was compressed or removed, and what to do instead', () => {
    expect(NO_ROW_TO_COPY).toMatch(/compressed or removed/);
    expect(NO_ROW_TO_COPY).toMatch(/newer reply|new chat/);
  });
});
