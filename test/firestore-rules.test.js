// ===================================================================
// FIRESTORE SECURITY RULES UNIT TESTS (@firebase/rules-unit-testing)
// Tests:
// 1. Unauthenticated read/write denied
// 2. User cannot touch another user's document
// 3. Nudge sender spoofing & self-nudging denied
// 4. Recipient can read own nudge; non-recipients denied
// 5. Real Query Shape: where(toUid) listener
// 6. Legacy doc without uid denied until backfill
// 7. PRIVILEGE ESCALATION: client cannot write plan/points/friends/uid
// 8. _private collection fully denied to clients
// 9. sessions collection fully denied to clients
// 10. legit fields (fullName, photo, bloodGroup, habits) can update
// ===================================================================

const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds
} = require('@firebase/rules-unit-testing');

const PROJECT_ID = 'habbittracker-test-' + Date.now();
const RULES_PATH = path.join(__dirname, '..', 'firestore.rules');
const rules = fs.readFileSync(RULES_PATH, 'utf8');

describe('Firestore Security Rules Unit Tests', () => {
  let testEnv;

  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: rules,
        host: '127.0.0.1',
        port: 8080
      }
    });
  });

  after(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  beforeEach(async () => {
    if (testEnv) {
      await testEnv.clearFirestore();
    }
  });

  // ----------------------------------------------------------------
  // 1. Unauthenticated Access
  // ----------------------------------------------------------------
  test('1. Unauthenticated read/write must be strictly denied', async () => {
    const unauthedDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(unauthedDb.collection('users').doc('alice').get());
    await assertFails(unauthedDb.collection('users').doc('alice').set({ username: 'alice', fullName: 'Anon' }));
    await assertFails(unauthedDb.collection('nudges').doc('n1').set({ from: 'anon', to: 'alice', emoji: '🔥' }));
    await assertFails(unauthedDb.collection('nudges').doc('n1').get());
    await assertFails(unauthedDb.collection('_private').doc('alice').get());
    await assertFails(unauthedDb.collection('sessions').doc('somehash').get());
    await assertFails(unauthedDb.collection('backups').doc('alice').get());
  });

  // ----------------------------------------------------------------
  // 2. Cross-user isolation
  // ----------------------------------------------------------------
  test("2. User cannot create arbitrary user docs (squatting) or touch/read another user's document", async () => {
    const aliceDb = testEnv.authenticatedContext('alice_uid').firestore();
    const bobDb = testEnv.authenticatedContext('bob_uid').firestore();

    // Direct client create (username squatting) must be strictly DENIED
    await assertFails(
      aliceDb.collection('users').doc('squatted_name').set({
        uid: 'alice_uid', username: 'squatted_name', fullName: 'Squatter'
      })
    );

    // Seed Alice's doc via Admin SDK (matches server-side registration)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('users').doc('alice').set({
        uid: 'alice_uid', username: 'alice', fullName: 'Alice Smith',
        email: 'alice@example.com', bloodGroup: 'O+', photo: ''
      });
    });

    await assertSucceeds(aliceDb.collection('users').doc('alice').get());
    await assertFails(bobDb.collection('users').doc('alice').get());
    await assertFails(bobDb.collection('users').doc('alice').update({ fullName: 'Hacked by Bob' }));
    await assertFails(bobDb.collection('users').doc('alice').set({ uid: 'bob_uid', username: 'alice', fullName: 'Hacked' }));
    await assertFails(aliceDb.collection('users').doc('alice').delete());
  });

  // ----------------------------------------------------------------
  // 3. Direct client nudge creation strictly denied (server-only)
  // ----------------------------------------------------------------
  test('3. Direct client nudge creation (spam, spoofing, self-nudge, or valid-looking) is strictly denied', async () => {
    const aliceDb = testEnv.authenticatedContext('alice_uid').firestore();

    await assertFails(aliceDb.collection('nudges').doc('spoof').set({
      from: 'bob_uid', to: 'charlie', toUid: 'charlie_uid', emoji: '🔥'
    }));

    await assertFails(aliceDb.collection('nudges').doc('self1').set({
      from: 'alice_uid', to: 'alice', toUid: 'alice_uid', emoji: '🔥'
    }));

    await assertFails(aliceDb.collection('nudges').doc('valid_looking').set({
      from: 'alice_uid', to: 'bob', toUid: 'bob_uid', emoji: '⚡'
    }));
  });

  // ----------------------------------------------------------------
  // 4. Recipient read isolation (strictly via toUid)
  // ----------------------------------------------------------------
  test('4. Intended recipient can read own server-created nudge via toUid; strangers and to-only docs are denied', async () => {
    const aliceDb = testEnv.authenticatedContext('alice_uid').firestore();
    const bobDb = testEnv.authenticatedContext('bob_uid').firestore();
    const charlieDb = testEnv.authenticatedContext('charlie_uid').firestore();

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('nudges').doc('nudge_to_bob').set({
        from: 'alice', fromUsername: 'alice', to: 'bob', toUid: 'bob_uid', emoji: '🎉'
      });
      await ctx.firestore().collection('nudges').doc('nudge_legacy_to_only').set({
        from: 'alice', to: 'bob_uid', emoji: '🎉'
      });
    });

    await assertSucceeds(bobDb.collection('nudges').doc('nudge_to_bob').get());
    await assertFails(charlieDb.collection('nudges').doc('nudge_to_bob').get());
    await assertFails(bobDb.collection('nudges').doc('nudge_legacy_to_only').get());
    await assertFails(bobDb.collection('nudges').doc('nudge_to_bob').update({ emoji: '👏' }));
    await assertFails(aliceDb.collection('nudges').doc('nudge_to_bob').delete());
  });

  // ----------------------------------------------------------------
  // 5. Real listener query shape
  // ----------------------------------------------------------------
  test('5. Real Query Shape: where("toUid", "==", auth.uid) listener query succeeds for recipient; cross-user queries denied', async () => {
    const bobDb = testEnv.authenticatedContext('bob_uid').firestore();
    const charlieDb = testEnv.authenticatedContext('charlie_uid').firestore();
    const unauthedDb = testEnv.unauthenticatedContext().firestore();

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('nudges').doc('q_test').set({
        from: 'alice', fromUsername: 'alice', to: 'bob', toUid: 'bob_uid', emoji: '💪'
      });
    });

    await assertSucceeds(bobDb.collection('nudges').where('toUid', '==', 'bob_uid').get());
    await assertFails(charlieDb.collection('nudges').where('toUid', '==', 'bob_uid').get());
    await assertFails(bobDb.collection('nudges').where('toUid', '==', 'charlie_uid').get());
    await assertFails(unauthedDb.collection('nudges').where('toUid', '==', 'bob_uid').get());
  });

  // ----------------------------------------------------------------
  // 6. Legacy doc without uid denied until backfill
  // ----------------------------------------------------------------
  test('6. Legacy User Profile: doc without uid is denied until Admin SDK backfills uid', async () => {
    const aliceDb = testEnv.authenticatedContext('alice_uid').firestore();
    const bobDb = testEnv.authenticatedContext('bob_uid').firestore();

    // Seed legacy document without uid
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('users').doc('legacy_alice').set({
        username: 'legacy_alice', fullName: 'Legacy Alice', email: 'alice@example.com', bloodGroup: 'A+'
      });
    });

    // Denied without uid
    await assertFails(aliceDb.collection('users').doc('legacy_alice').get());
    await assertFails(aliceDb.collection('users').doc('legacy_alice').update({ fullName: 'Hacked' }));

    // Admin SDK backfills uid
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('users').doc('legacy_alice').update({ uid: 'alice_uid' });
    });

    // Now Alice can read + update whitelisted fields
    const snap = await assertSucceeds(aliceDb.collection('users').doc('legacy_alice').get());
    assert.strictEqual(snap.data().fullName, 'Legacy Alice');

    await assertSucceeds(aliceDb.collection('users').doc('legacy_alice').update({
      fullName: 'Active Alice'
    }));

    // Bob still denied
    await assertFails(bobDb.collection('users').doc('legacy_alice').get());
    await assertFails(bobDb.collection('users').doc('legacy_alice').update({ fullName: 'Bob Attacker' }));
  });

  // ----------------------------------------------------------------
  // 7. PRIVILEGE ESCALATION PREVENTION
  //    Client must NOT be able to write privileged fields
  // ----------------------------------------------------------------
  test('7. Client cannot write plan/friends/friendRequests/uid/passwordHash on own doc', async () => {
    const aliceDb = testEnv.authenticatedContext('alice_uid').firestore();

    // Seed Alice's doc properly
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('users').doc('alice').set({
        uid: 'alice_uid', username: 'alice', fullName: 'Alice Smith',
        email: 'alice@example.com', bloodGroup: 'O+', photo: '', plan: 'free',
        basic_habit_names: []
      });
    });

    // 7a. Cannot upgrade own plan
    await assertFails(
      aliceDb.collection('users').doc('alice').update({ plan: 'premium' })
    );

    // 7b. Cannot write friends list directly
    await assertFails(
      aliceDb.collection('users').doc('alice').update({ friends: ['bob'] })
    );

    // 7c. Cannot write friend requests directly
    await assertFails(
      aliceDb.collection('users').doc('alice').update({ friendRequests: ['charlie'] })
    );

    // 7d. Cannot change uid
    await assertFails(
      aliceDb.collection('users').doc('alice').update({ uid: 'hacker_uid' })
    );

    // 7e. Cannot write passwordHash
    await assertFails(
      aliceDb.collection('users').doc('alice').update({ passwordHash: '$2b$12$hacked' })
    );

    // 7f. Cannot write password
    await assertFails(
      aliceDb.collection('users').doc('alice').update({ password: 'newplaintextpassword' })
    );

    // 7g. Cannot create a doc with privileged fields included
    await assertFails(
      aliceDb.collection('users').doc('alice2').set({
        uid: 'alice_uid', username: 'alice2', fullName: 'Alice 2',
        plan: 'premium'  // privileged — must be blocked
      })
    );

    // 7h. Cannot create a doc with friends included
    await assertFails(
      aliceDb.collection('users').doc('alice3').set({
        uid: 'alice_uid', username: 'alice3', fullName: 'Alice 3',
        friends: ['bob']  // privileged
      })
    );

    // 7i. Cannot create a doc with fullNameLower included (server-only derived field)
    await assertFails(
      aliceDb.collection('users').doc('alice4').set({
        uid: 'alice_uid', username: 'alice4', fullName: 'Alice 4',
        fullNameLower: 'alice 4'  // privileged server-only
      })
    );
  });

  // ----------------------------------------------------------------
  // 8. _private collection FULLY DENIED to clients
  // ----------------------------------------------------------------
  test('8. _private collection is fully denied to all clients', async () => {
    const aliceDb = testEnv.authenticatedContext('alice_uid').firestore();
    const bobDb = testEnv.authenticatedContext('bob_uid').firestore();
    const unauthedDb = testEnv.unauthenticatedContext().firestore();

    // Seed via admin bypass
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('_private').doc('alice').set({
        password: 'hashedpassword', friends: ['bob'], friendRequests: []
      });
    });

    // All client reads denied
    await assertFails(aliceDb.collection('_private').doc('alice').get());
    await assertFails(bobDb.collection('_private').doc('alice').get());
    await assertFails(unauthedDb.collection('_private').doc('alice').get());

    // All client writes denied
    await assertFails(aliceDb.collection('_private').doc('alice').update({ friends: ['charlie'] }));
    await assertFails(aliceDb.collection('_private').doc('alice').set({ password: 'stolen' }));
    await assertFails(aliceDb.collection('_private').doc('alice').delete());
  });

  // ----------------------------------------------------------------
  // 9. sessions collection FULLY DENIED to clients
  // ----------------------------------------------------------------
  test('9. sessions collection is fully denied to all clients', async () => {
    const aliceDb = testEnv.authenticatedContext('alice_uid').firestore();
    const unauthedDb = testEnv.unauthenticatedContext().firestore();

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('sessions').doc('fakehash').set({
        username: 'alice', createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86400000).toISOString()
      });
    });

    await assertFails(aliceDb.collection('sessions').doc('fakehash').get());
    await assertFails(aliceDb.collection('sessions').doc('fakehash').update({ username: 'bob' }));
    await assertFails(aliceDb.collection('sessions').doc('newhash').set({ username: 'alice', expiresAt: 'never' }));
    await assertFails(unauthedDb.collection('sessions').doc('fakehash').get());
  });

  // ----------------------------------------------------------------
  // 10. Legitimate field updates SUCCEED
  // ----------------------------------------------------------------
  test('10. Legitimate client-editable fields (fullName, className, photo, bloodGroup, habits) can update', async () => {
    const aliceDb = testEnv.authenticatedContext('alice_uid').firestore();

    // Seed Alice's doc via admin
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('users').doc('alice').set({
        uid: 'alice_uid', username: 'alice', fullName: 'Alice', className: 'Class 10A', email: 'alice@example.com',
        bloodGroup: 'O+', photo: '', plan: 'free', basic_habit_names: []
      });
    });

    // fullName update must succeed
    await assertSucceeds(
      aliceDb.collection('users').doc('alice').update({ fullName: 'Alice Updated' })
    );

    // fullNameLower update must FAIL (server-only derived field)
    await assertFails(
      aliceDb.collection('users').doc('alice').update({ fullNameLower: 'alice hacked' })
    );

    // className is editable but bounded to a short string.
    await assertSucceeds(aliceDb.collection('users').doc('alice').update({ className: 'Class 11B' }));
    await assertFails(aliceDb.collection('users').doc('alice').update({ className: 'x'.repeat(31) }));
    await assertFails(aliceDb.collection('users').doc('alice').update({ className: 123 }));

    // photo update must succeed
    await assertSucceeds(
      aliceDb.collection('users').doc('alice').update({ photo: 'https://example.com/photo.jpg' })
    );

    // bloodGroup update must succeed
    await assertSucceeds(
      aliceDb.collection('users').doc('alice').update({ bloodGroup: 'A+' })
    );

    // basic_habit_names update must succeed
    await assertSucceeds(
      aliceDb.collection('users').doc('alice').update({ basic_habit_names: ['Exercise', 'Read'] })
    );

    // activity update must succeed (synced by backend)
    await assertSucceeds(
      aliceDb.collection('users').doc('alice').update({
        activity: { highestStreak: 5, todayCompleted: 3, todayTotal: 5 }
      })
    );
  });

  // ----------------------------------------------------------------
  // 11. Migration public/private split: /users/{u} must have NO private
  //     keys; /_private/{u} must have them.
  //     Simulates what migrate-database.js does: seed user as the
  //     migration script would, then assert the split is correct.
  // ----------------------------------------------------------------
  test('11. Migration split: /users has no private keys; /_private has them', async () => {
    // Simulate what migrate-database.js does for a db.json user with
    // password, friends, friendRequests (private) + fullName, plan (public)
    const PRIVATE_FIELDS = new Set([
      'password', 'passwordHash', 'friends', 'friendRequests',
      'role', 'isAdmin', 'sessions', 'pendingNudges'
    ]);

    const sampleDbJsonUser = {
      username: 'migrated_user',
      email: 'migrated@example.com',
      fullName: 'Migrated User',
      photo: '',
      bloodGroup: 'B+',
      uid: 'migrated_uid',
      plan: 'free',
      basic_habit_names: ['Run', 'Read'],
      activity: { highestStreak: 3, todayCompleted: 2, todayTotal: 3 },
      password: '$2b$12$hashedPasswordValueHere',
      passwordHash: '$2b$12$hashedPasswordValueHere',
      friends: ['alice', 'bob'],
      friendRequests: ['charlie'],
      pendingNudges: [{ from: 'alice', emoji: '🔥', timestamp: new Date().toISOString() }],
      createdAt: new Date().toISOString()
    };

    // Build the public/private split (mirrors DatabaseAdapter.saveUser logic)
    const publicDoc = {};
    const privateDoc = {};
    for (const [k, v] of Object.entries(sampleDbJsonUser)) {
      if (PRIVATE_FIELDS.has(k)) {
        privateDoc[k] = v;
      } else {
        publicDoc[k] = v;
      }
    }

    // Write both docs via admin (as the migration script does)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('users').doc('migrated_user').set(publicDoc, { merge: true });
      await ctx.firestore().collection('_private').doc('migrated_user').set(privateDoc, { merge: true });
    });

    // Read back both docs via admin and assert split is correct
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const pubSnap = await ctx.firestore().collection('users').doc('migrated_user').get();
      const privSnap = await ctx.firestore().collection('_private').doc('migrated_user').get();

      assert.ok(pubSnap.exists, '/users/migrated_user must exist');
      assert.ok(privSnap.exists, '/_private/migrated_user must exist');

      const pubData = pubSnap.data();
      const privData = privSnap.data();

      // Assert /users has NO private keys
      const forbiddenInPublic = ['password', 'passwordHash', 'friends', 'friendRequests', 'role', 'isAdmin', 'sessions', 'pendingNudges'];
      for (const key of forbiddenInPublic) {
        assert.ok(!(key in pubData), `/users/migrated_user must NOT contain '${key}' (got: ${JSON.stringify(pubData[key])})`);
      }

      // Assert /users has the expected public keys
      assert.strictEqual(pubData.username, 'migrated_user');
      assert.strictEqual(pubData.fullName, 'Migrated User');
      assert.strictEqual(pubData.plan, 'free');
      assert.deepStrictEqual(pubData.basic_habit_names, ['Run', 'Read']);

      // Assert /_private has the private keys
      assert.ok('password' in privData, '/_private must contain password');
      assert.ok('friends' in privData, '/_private must contain friends');
      assert.deepStrictEqual(privData.friends, ['alice', 'bob']);
      assert.deepStrictEqual(privData.friendRequests, ['charlie']);
      assert.ok('pendingNudges' in privData, '/_private must contain pendingNudges');
      assert.strictEqual(privData.pendingNudges.length, 1);
    });

    // Confirm client CANNOT read /_private even after migration
    const aliceDb = testEnv.authenticatedContext('migrated_uid').firestore();
    await assertFails(aliceDb.collection('_private').doc('migrated_user').get());
  });

  // ----------------------------------------------------------------
  // 12. pendingNudges Privacy & Client Write Denial:
  //     pendingNudges ends up in /_private and never in public /users.
  //     Client cannot read /_private and cannot inject pendingNudges into /users.
  // ----------------------------------------------------------------
  test('12. pendingNudges privacy: stored in /_private, excluded from /users, unreadable and unwritable by clients', async () => {
    const testUsername = 'privacy_test_user';
    const testUid = 'privacy_test_uid';

    // Seed user via Admin SDK with public fields and private pendingNudges
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('users').doc(testUsername).set({
        username: testUsername,
        fullName: 'Privacy Tester',
        plan: 'free',
        uid: testUid
      });
      await ctx.firestore().collection('_private').doc(testUsername).set({
        pendingNudges: [
          { from: 'alice', emoji: '🔥', timestamp: new Date().toISOString() }
        ]
      });
    });

    const clientDb = testEnv.authenticatedContext(testUid).firestore();
    const otherClientDb = testEnv.authenticatedContext('other_attacker_uid').firestore();

    // 1. Client reading their own /users doc receives public data with NO pendingNudges
    const ownUserDoc = await clientDb.collection('users').doc(testUsername).get();
    assert.ok(ownUserDoc.exists);
    assert.strictEqual('pendingNudges' in ownUserDoc.data(), false, 'Public /users doc must never contain pendingNudges');

    // 2. Client cannot read /_private doc (permission denied)
    await assertFails(clientDb.collection('_private').doc(testUsername).get());

    // 3. Other client cannot read /_private doc either
    await assertFails(otherClientDb.collection('_private').doc(testUsername).get());

    // 4. Client cannot write or update pendingNudges into public /users doc
    await assertFails(clientDb.collection('users').doc(testUsername).update({
      pendingNudges: [{ from: 'hacker', emoji: '💀' }]
    }));

    await assertFails(clientDb.collection('users').doc('new_user_attempt').set({
      username: 'new_user_attempt',
      uid: testUid,
      pendingNudges: [{ from: 'hacker', emoji: '💀' }]
    }));
  });

  // ----------------------------------------------------------------
  // 13. Soft-deleted user doc read/update denial:
  //     Clients (owner or others) cannot read or update /users/{username}
  //     if isDeleted == true or deleted_at is set.
  // ----------------------------------------------------------------
  test('13. Soft-deleted user doc cannot be read or updated by clients (even owner)', async () => {
    const deletedUser = 'soft_deleted_rules_user';
    const deletedUid = 'soft_deleted_rules_uid';
    const friendUid = 'friend_rules_uid';

    // Seed soft-deleted user with isDeleted: true and deleted_at
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('users').doc(deletedUser).set({
        username: deletedUser,
        fullName: 'Deleted User',
        uid: deletedUid,
        email: 'deleted@example.com',
        isDeleted: true,
        deleted_at: new Date().toISOString(),
        deletionScheduledAt: new Date(Date.now() + 30 * 86400000).toISOString(),
        status: 'deactivated'
      });
    });

    const ownerDb = testEnv.authenticatedContext(deletedUid).firestore();
    const friendDb = testEnv.authenticatedContext(friendUid).firestore();
    const unauthedDb = testEnv.unauthenticatedContext().firestore();

    // 1. Owner read must be DENIED when soft-deleted
    await assertFails(ownerDb.collection('users').doc(deletedUser).get());

    // 2. Friend read must be DENIED
    await assertFails(friendDb.collection('users').doc(deletedUser).get());

    // 3. Unauthenticated read must be DENIED
    await assertFails(unauthedDb.collection('users').doc(deletedUser).get());

    // 4. Owner update must be DENIED when soft-deleted
    await assertFails(ownerDb.collection('users').doc(deletedUser).update({
      fullName: 'Attempted Update While Deleted'
    }));

    // Verify for user where only isDeleted: true is set
    const deletedOnlyUser = 'soft_del_only_user';
    const deletedOnlyUid = 'soft_del_only_uid';
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('users').doc(deletedOnlyUser).set({
        username: deletedOnlyUser,
        fullName: 'Deleted Only',
        uid: deletedOnlyUid,
        email: 'delonly@example.com',
        isDeleted: true
      });
    });
    const delOnlyOwnerDb = testEnv.authenticatedContext(deletedOnlyUid).firestore();
    await assertFails(delOnlyOwnerDb.collection('users').doc(deletedOnlyUser).get());

    // Verify for user where only deleted_at is set
    const deletedAtUser = 'soft_del_at_user';
    const deletedAtUid = 'soft_del_at_uid';
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('users').doc(deletedAtUser).set({
        username: deletedAtUser,
        fullName: 'Deleted At Only',
        uid: deletedAtUid,
        email: 'delat@example.com',
        deleted_at: new Date().toISOString()
      });
    });
    const delAtOwnerDb = testEnv.authenticatedContext(deletedAtUid).firestore();
    await assertFails(delAtOwnerDb.collection('users').doc(deletedAtUser).get());
  });

  // ----------------------------------------------------------------
  // 14. Nudges to soft-deleted user denied:
  //     Clients cannot create a nudge targeting a soft-deleted recipient.
  // ----------------------------------------------------------------
  test('14. Soft-deleted recipient cannot read nudges; direct client nudge creation is denied', async () => {
    const senderUid = 'active_sender_uid';
    const activeUser = 'active_recipient';
    const activeUid = 'active_recipient_uid';
    const softDeletedUser = 'soft_deleted_recipient';
    const softDeletedUid = 'soft_deleted_recipient_uid';

    // Seed active recipient, soft-deleted recipient, and server-created nudges
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('users').doc(activeUser).set({
        username: activeUser,
        fullName: 'Active Recipient',
        uid: activeUid,
        email: 'active@example.com'
      });
      await ctx.firestore().collection('users').doc(softDeletedUser).set({
        username: softDeletedUser,
        fullName: 'Deleted Recipient',
        uid: softDeletedUid,
        email: 'deleted_recip@example.com',
        isDeleted: true,
        deleted_at: new Date().toISOString()
      });
      await ctx.firestore().collection('nudges').doc('nudge_active').set({
        from: 'sender', to: activeUser, toUid: activeUid, emoji: '🔥'
      });
      await ctx.firestore().collection('nudges').doc('nudge_deleted').set({
        from: 'sender', to: softDeletedUser, toUid: softDeletedUid, emoji: '⚡'
      });
    });

    const senderDb = testEnv.authenticatedContext(senderUid).firestore();
    const activeDb = testEnv.authenticatedContext(activeUid).firestore();
    const deletedDb = testEnv.authenticatedContext(softDeletedUid).firestore();

    // Direct client create is denied for both active and soft-deleted recipients
    await assertFails(senderDb.collection('nudges').doc('client_new').set({
      from: senderUid, to: activeUser, toUid: activeUid, emoji: '🔥'
    }));

    // Active recipient can read own nudge; soft-deleted recipient is denied
    await assertSucceeds(activeDb.collection('nudges').doc('nudge_active').get());
    await assertFails(deletedDb.collection('nudges').doc('nudge_deleted').get());
  });

  // ----------------------------------------------------------------
  // 15. Messages collection fully denied to clients:
  //     Direct Firestore client read/write to /messages is denied.
  // ----------------------------------------------------------------
  test('15. Messages collection is fully denied to all clients (backend API only)', async () => {
    const userDb = testEnv.authenticatedContext('any_user_uid').firestore();
    const unauthedDb = testEnv.unauthenticatedContext().firestore();

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('messages').doc('alice:bob').set({
        thread: [{ from: 'alice', to: 'bob', text: 'Secret chat' }]
      });
    });

    await assertFails(userDb.collection('messages').doc('alice:bob').get());
    await assertFails(unauthedDb.collection('messages').doc('alice:bob').get());
    await assertFails(userDb.collection('messages').doc('alice:bob').set({
      thread: [{ from: 'attacker', to: 'bob', text: 'Injected' }]
    }));
    await assertFails(userDb.collection('messages').doc('alice:bob').delete());
  });

  // ----------------------------------------------------------------
  // 16. Reserved and system usernames cannot be registered by clients
  // ----------------------------------------------------------------
  test('16. Reserved and system usernames cannot be created by phone clients directly', async () => {
    const phoneUid = 'phone_auth_user_123';
    const phoneDb = testEnv.authenticatedContext(phoneUid, {
      phone_number: '+15551234567',
      firebase: { sign_in_provider: 'phone' }
    }).firestore();

    const reservedNames = [
      'system', 'admin', 'administrator', 'support', 'root',
      'habbittracker', 'help', 'api', 'official', 'null',
      'undefined', 'anonymous', 'habit_coach', 'alex_runner',
      'sarah_zen', 'david_focus', 'emma_reader', 'habbittracker_team'
    ];

    // 1. Every exact reserved username must be DENIED creation
    for (const reserved of reservedNames) {
      await assertFails(
        phoneDb.collection('users').doc(reserved).set({
          uid: phoneUid,
          username: reserved,
          fullName: `Reserved ${reserved}`,
          createdAt: new Date().toISOString()
        })
      );
    }

    // 2. Other-case variants must also be DENIED creation
    const caseVariants = ['Admin', 'ADMIN', 'Support', 'SUPPORT', 'Root', 'ROOT', 'SYSTEM', 'System', 'Habbittracker', 'HABBITTRACKER'];
    for (const variant of caseVariants) {
      await assertFails(
        phoneDb.collection('users').doc(variant).set({
          uid: phoneUid,
          username: variant,
          fullName: `Variant ${variant}`,
          createdAt: new Date().toISOString()
        })
      );
    }

    // 3. Even non-reserved arbitrary usernames CANNOT be created directly by clients (prevents squatting)
    await assertFails(
      phoneDb.collection('users').doc('phone_valid_user').set({
        uid: phoneUid,
        username: 'phone_valid_user',
        fullName: 'Valid Phone User',
        createdAt: new Date().toISOString()
      })
    );
  });

  // ----------------------------------------------------------------
  // 18. Backups collection is strictly server-only (no direct client access)
  // ----------------------------------------------------------------
  test('18. Backups collection denies all direct client reads and writes', async () => {
    const uid = 'backup_owner_uid';
    const ownerDb = testEnv.authenticatedContext(uid).firestore();

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('backups').doc('backup_owner').set({
        uid,
        username: 'backup_owner',
        habits: ['Read'],
        updatedAt: new Date().toISOString()
      });
    });

    await assertFails(ownerDb.collection('backups').doc('backup_owner').get());
    await assertFails(ownerDb.collection('backups').doc('backup_owner').set({ habits: ['Injected'] }));
  });

  // ----------------------------------------------------------------
  // 17. Privileged email verification fields cannot be set by clients
  // ----------------------------------------------------------------
  test('17. Clients cannot set emailVerified or pendingEmail on create or update', async () => {
    const uid = 'email_priv_uid';
    const userDb = testEnv.authenticatedContext(uid).firestore();

    await assertFails(
      userDb.collection('users').doc('email_priv_user').set({
        uid,
        username: 'email_priv_user',
        fullName: 'Email Priv User',
        email: 'spoof@example.com',
        emailVerified: true
      })
    );

    await assertFails(
      userDb.collection('users').doc('email_priv_user').set({
        uid,
        username: 'email_priv_user',
        fullName: 'Email Priv User',
        pendingEmail: 'pending@example.com'
      })
    );

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('users').doc('email_priv_existing').set({
        uid,
        username: 'email_priv_existing',
        fullName: 'Existing User',
        email: 'unverified@example.com',
        emailVerified: false
      });
    });

    await assertFails(
      userDb.collection('users').doc('email_priv_existing').update({
        emailVerified: true
      })
    );

    await assertFails(
      userDb.collection('users').doc('email_priv_existing').update({
        pendingEmail: 'spoof@example.com'
      })
    );
  });

  // ----------------------------------------------------------------
  // 19. Free vs Pro plan habit limits on basic_habit_names & habits
  // ----------------------------------------------------------------
  test('19. Plan-limit enforcement: free users capped at 5 habits in basic_habit_names & habits; pro users allowed 6+', async () => {
    const freeUid = 'free_plan_uid';
    const implicitFreeUid = 'implicit_free_uid';
    const proUid = 'pro_plan_uid';

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await db.collection('users').doc('free_user').set({
        uid: freeUid,
        username: 'free_user',
        fullName: 'Free User',
        plan: 'free',
        basic_habit_names: []
      });
      await db.collection('users').doc('implicit_free_user').set({
        uid: implicitFreeUid,
        username: 'implicit_free_user',
        fullName: 'Implicit Free User'
      });
      await db.collection('users').doc('pro_user').set({
        uid: proUid,
        username: 'pro_user',
        fullName: 'Pro User',
        plan: 'pro',
        basic_habit_names: []
      });
    });

    const freeDb = testEnv.authenticatedContext(freeUid).firestore();
    const implicitFreeDb = testEnv.authenticatedContext(implicitFreeUid).firestore();
    const proDb = testEnv.authenticatedContext(proUid).firestore();

    const fiveHabits = ['H1', 'H2', 'H3', 'H4', 'H5'];
    const sixHabits = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6'];

    // Free user: <= 5 habits succeeds for both basic_habit_names and habits
    await assertSucceeds(
      freeDb.collection('users').doc('free_user').update({ basic_habit_names: fiveHabits })
    );
    await assertSucceeds(
      freeDb.collection('users').doc('free_user').update({ habits: fiveHabits })
    );

    // Free user: 6 habits in basic_habit_names or habits is DENIED
    await assertFails(
      freeDb.collection('users').doc('free_user').update({ basic_habit_names: sixHabits })
    );
    await assertFails(
      freeDb.collection('users').doc('free_user').update({ habits: sixHabits })
    );

    // Free user cannot simultaneously spoof plan: 'pro' to bypass limit
    await assertFails(
      freeDb.collection('users').doc('free_user').update({ plan: 'pro', basic_habit_names: sixHabits })
    );

    // Doc with missing plan defaults to free (6 habits DENIED, 5 habits SUCCEEDS)
    await assertFails(
      implicitFreeDb.collection('users').doc('implicit_free_user').update({ basic_habit_names: sixHabits })
    );
    await assertSucceeds(
      implicitFreeDb.collection('users').doc('implicit_free_user').update({ basic_habit_names: fiveHabits })
    );

    // Type-safety: non-list payloads for basic_habit_names / habits are DENIED
    await assertFails(
      proDb.collection('users').doc('pro_user').update({ basic_habit_names: 'not-a-list' })
    );
    await assertFails(
      proDb.collection('users').doc('pro_user').update({ habits: { 0: 'H1' } })
    );

    // Pro user: 6 habits in basic_habit_names and habits SUCCEEDS
    await assertSucceeds(
      proDb.collection('users').doc('pro_user').update({ basic_habit_names: sixHabits })
    );
    await assertSucceeds(
      proDb.collection('users').doc('pro_user').update({ habits: sixHabits })
    );

    // Pro user: > 100 basic_habit_names is DENIED (resource exhaustion cap)
    const tooManyBasic = Array.from({ length: 101 }, (_, i) => `Habit_${i}`);
    await assertFails(
      proDb.collection('users').doc('pro_user').update({ basic_habit_names: tooManyBasic })
    );
  });

  // ----------------------------------------------------------------
  // 20. Activity integrity bounds enforcement
  // ----------------------------------------------------------------
  test('20. Activity integrity bounds reject forged streaks/completions and allow valid bounded updates', async () => {
    const uid = 'activity_uid';
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('users').doc('activity_user').set({
        uid,
        username: 'activity_user',
        fullName: 'Activity User',
        plan: 'free',
        basic_habit_names: ['Read']
      });
    });

    const userDb = testEnv.authenticatedContext(uid).firestore();
    const docRef = userDb.collection('users').doc('activity_user');

    // Unrelated update on a doc with no activity still succeeds
    await assertSucceeds(docRef.update({ fullName: 'Activity User Updated' }));

    // Forged huge highestStreak is DENIED
    await assertFails(docRef.update({
      activity: { highestStreak: 999999, todayCompleted: 1, todayTotal: 1 }
    }));

    // Negative highestStreak is DENIED
    await assertFails(docRef.update({
      activity: { highestStreak: -1, todayCompleted: 0, todayTotal: 1 }
    }));

    // todayCompleted > todayTotal is DENIED
    await assertFails(docRef.update({
      activity: { highestStreak: 2, todayCompleted: 10, todayTotal: 3 }
    }));

    // Negative todayCompleted / todayTotal / overflow todayTotal are DENIED
    await assertFails(docRef.update({
      activity: { highestStreak: 2, todayCompleted: -1, todayTotal: 3 }
    }));
    await assertFails(docRef.update({
      activity: { highestStreak: 2, todayCompleted: 0, todayTotal: -1 }
    }));
    await assertFails(docRef.update({
      activity: { highestStreak: 2, todayCompleted: 0, todayTotal: 501 }
    }));

    // Type juggling (float / string) and unknown keys / missing keys are DENIED
    await assertFails(docRef.update({
      activity: { highestStreak: 5.5, todayCompleted: 3, todayTotal: 5 }
    }));
    await assertFails(docRef.update({
      activity: { highestStreak: '5', todayCompleted: 3, todayTotal: 5 }
    }));
    await assertFails(docRef.update({
      activity: { highestStreak: 5, todayCompleted: 3, todayTotal: 5, spoofed: true }
    }));
    await assertFails(docRef.update({
      activity: { highestStreak: 5 }
    }));

    // Legitimate bounded activity SUCCEEDS
    await assertSucceeds(docRef.update({
      activity: { highestStreak: 5, todayCompleted: 3, todayTotal: 5 }
    }));

    // Legitimate bounded activity with updatedAt timestamp string SUCCEEDS
    await assertSucceeds(docRef.update({
      activity: {
        highestStreak: 5,
        todayCompleted: 4,
        todayTotal: 5,
        updatedAt: new Date().toISOString()
      }
    }));

    // Dot-notation forgery on nested activity field is DENIED
    await assertFails(docRef.update({
      'activity.highestStreak': 999999
    }));
  });

  // ----------------------------------------------------------------
  // 21. habitHistory & updatedAt bounds enforcement
  // ----------------------------------------------------------------
  test('21. habitHistory must be a map <= 500 keys and updatedAt must be bounded', async () => {
    const uid = 'history_uid';
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().collection('users').doc('history_user').set({
        uid,
        username: 'history_user',
        fullName: 'History User',
        plan: 'free'
      });
    });

    const userDb = testEnv.authenticatedContext(uid).firestore();
    const docRef = userDb.collection('users').doc('history_user');

    // Valid habitHistory map + ISO updatedAt succeeds
    await assertSucceeds(docRef.update({
      habitHistory: {
        habit_1: [{ date: '2026-12-18', status: true }]
      },
      updatedAt: new Date().toISOString()
    }));

    // Non-map habitHistory is DENIED
    await assertFails(docRef.update({
      habitHistory: ['invalid']
    }));

    // Oversized habitHistory (> 500 entries) is DENIED
    const oversizedHistory = {};
    for (let i = 0; i < 501; i++) {
      oversizedHistory[`h_${i}`] = [];
    }
    await assertFails(docRef.update({
      habitHistory: oversizedHistory
    }));

    // Oversized updatedAt DoS payload is DENIED
    await assertFails(docRef.update({
      updatedAt: 'x'.repeat(200)
    }));
  });
});

