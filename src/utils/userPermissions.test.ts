import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_LOCATIONS_VALUE,
  USER_PERMISSION_HEADERS,
  USER_PERMISSION_SHEET_NAME,
  canUserAccessModule,
  canUserManageUsers,
  encodeRemarksWithModules,
  isAdminRole,
  isGlobalLocationAccess,
  isOfficialMagicBusEmail,
  isReadOnlyUser,
  matchesAssignedLocation,
  normalizeOfficialEmail,
  normalizePermissionLevel,
  normalizeUserRole,
  parseRemarksAndModules,
} from './userPermissions.ts';

test('User Permissions sheet schema matches exact 12 columns A-L', () => {
  assert.equal(USER_PERMISSION_SHEET_NAME, 'User Permissions');
  assert.deepEqual(USER_PERMISSION_HEADERS, [
    'User ID',
    'Employee Name',
    'Email ID',
    'Location',
    'Role',
    'Permission',
    'Status',
    'Added Date',
    'Added By',
    'Modified Date',
    'Modified By',
    'Remarks',
  ]);
});

test('strict @magicbusindia.org email validation normalizes case and rejects external domains', () => {
  assert.equal(normalizeOfficialEmail('  Sanju.Kumar@MAGICBUSINDIA.ORG '), 'sanju.kumar@magicbusindia.org');
  assert.equal(isOfficialMagicBusEmail('sanju.kumar@magicbusindia.org'), true);
  assert.equal(isOfficialMagicBusEmail('  Riya.Das+ops@MAGICBUSINDIA.ORG '), true);
  assert.equal(isOfficialMagicBusEmail('user@gmail.com'), false);
  assert.equal(isOfficialMagicBusEmail('user@yahoo.com'), false);
  assert.equal(isOfficialMagicBusEmail('user@magicbus.org'), false);
  assert.equal(isOfficialMagicBusEmail('user@evil-magicbusindia.org'), false);
  assert.equal(isOfficialMagicBusEmail('user@magicbusindia.org.evil.com'), false);
  assert.equal(isOfficialMagicBusEmail('not-an-email'), false);
  assert.equal(isOfficialMagicBusEmail(''), false);
});

test('role and permission normalization map legacy and canonical roles cleanly', () => {
  assert.equal(normalizeUserRole('Admin'), 'Admin');
  assert.equal(normalizeUserRole('Administrator'), 'Admin');
  assert.equal(normalizeUserRole('Store Manager'), 'Store Manager');
  assert.equal(normalizeUserRole('Stock Manager'), 'Store Manager');
  assert.equal(normalizeUserRole('Approver'), 'Store Manager');
  assert.equal(normalizeUserRole('Store Officer'), 'Store Officer');
  assert.equal(normalizeUserRole('Viewer'), 'Viewer');
  assert.equal(normalizeUserRole('Unknown'), 'Viewer');

  assert.equal(isAdminRole('Admin'), true);
  assert.equal(isAdminRole('Administrator'), true);
  assert.equal(isAdminRole('Store Manager'), false);

  assert.equal(normalizePermissionLevel('Full Access', 'Store Officer'), 'Full Access');
  assert.equal(normalizePermissionLevel('Read Only', 'Admin'), 'Read Only');
  assert.equal(normalizePermissionLevel('Custom', 'Store Officer'), 'Custom');
  assert.equal(normalizePermissionLevel('', 'Viewer'), 'Read Only');
  assert.equal(normalizePermissionLevel('', 'Store Officer'), 'Full Access');
});

test('custom module permissions round-trip inside Remarks column cleanly', () => {
  const encoded = encodeRemarksWithModules('Regional store lead', 'Custom', ['inwards', 'outwards', 'reports']);
  assert.equal(encoded, 'Regional store lead [MODULES:inwards,outwards,reports]');

  const parsed = parseRemarksAndModules(encoded);
  assert.equal(parsed.remarks, 'Regional store lead');
  assert.deepEqual(parsed.customModules, ['inwards', 'outwards', 'reports']);

  const nonCustom = encodeRemarksWithModules('Standard note [MODULES:inwards]', 'Full Access', ['inwards']);
  assert.equal(nonCustom, 'Standard note');
});

test('RBAC, Read Only write block, and User Access management permissions enforce strictly', () => {
  const adminAll = { role: 'Admin' as const, permission: 'Full Access' as const, location: ALL_LOCATIONS_VALUE };
  assert.equal(isGlobalLocationAccess(adminAll), true);
  assert.equal(canUserManageUsers(adminAll), true);
  assert.equal(canUserAccessModule(adminAll, 'inwards', 'write'), true);

  const adminReadOnly = { role: 'Admin' as const, permission: 'Read Only' as const, location: 'Kolkata' };
  assert.equal(isGlobalLocationAccess(adminReadOnly), false);
  assert.equal(isReadOnlyUser(adminReadOnly), true);
  assert.equal(canUserManageUsers(adminReadOnly), false);
  assert.equal(canUserAccessModule(adminReadOnly, 'reports', 'read'), true);
  assert.equal(canUserAccessModule(adminReadOnly, 'inwards', 'write'), false);

  const officer = { role: 'Store Officer' as const, permission: 'Full Access' as const, location: 'Kolkata' };
  assert.equal(isGlobalLocationAccess(officer), false);
  assert.equal(canUserManageUsers(officer), false);
  assert.equal(canUserAccessModule(officer, 'inwards', 'write'), true);
  assert.equal(canUserAccessModule(officer, 'users', 'read'), false);

  const viewer = { role: 'Viewer' as const, permission: 'Full Access' as const, location: 'Kolkata' };
  assert.equal(isReadOnlyUser(viewer), true);
  assert.equal(canUserAccessModule(viewer, 'reports', 'read'), true);
  assert.equal(canUserAccessModule(viewer, 'outwards', 'write'), false);

  const customUser = {
    role: 'Store Officer' as const,
    permission: 'Custom' as const,
    customModules: ['dashboard' as const, 'reports' as const],
  };
  assert.equal(canUserAccessModule(customUser, 'reports', 'read'), true);
  assert.equal(canUserAccessModule(customUser, 'inwards', 'write'), false);
  assert.equal(canUserManageUsers(customUser), false);
});

test('matchesAssignedLocation supports ID, code, name, and multi-location strings', () => {
  const dir = [
    { locationId: 'LOC-001', locationCode: 'KOL-HQ', locationName: 'Kolkata Head Office' },
    { locationId: 'LOC-002', locationCode: 'DEL-REG', locationName: 'Delhi Regional Store' },
  ];
  assert.equal(matchesAssignedLocation('All Locations', 'LOC-001', 'Kolkata Head Office', dir), true);
  assert.equal(matchesAssignedLocation('Kolkata Head Office', 'LOC-001', 'Kolkata Head Office', dir), true);
  assert.equal(matchesAssignedLocation('LOC-001', '', 'Kolkata Head Office', dir), true);
  assert.equal(matchesAssignedLocation('KOL-HQ', 'LOC-001', '', dir), true);
  assert.equal(matchesAssignedLocation('Kolkata Head Office', 'LOC-002', 'Delhi Regional Store', dir), false);
  assert.equal(matchesAssignedLocation('Kolkata Head Office, Delhi Regional Store', 'LOC-002', '', dir), true);
  assert.equal(matchesAssignedLocation('', 'LOC-001', 'Kolkata Head Office', dir), false);
});
