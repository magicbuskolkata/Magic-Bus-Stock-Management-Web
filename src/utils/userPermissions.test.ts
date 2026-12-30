import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_LOCATIONS_VALUE,
  USER_PERMISSION_HEADERS,
  USER_PERMISSION_SHEET_NAME,
  aggregateActiveUserLocations,
  canUserAccessModule,
  canUserManageUsers,
  encodeRemarksWithModules,
  filterAuthorizedLocations,
  isAdminRole,
  isGlobalLocationAccess,
  isLocationIdAuthorized,
  isOfficialMagicBusEmail,
  isReadOnlyUser,
  matchesAssignedLocation,
  normalizeOfficialEmail,
  normalizePermissionLevel,
  normalizeUserRole,
  parseRemarksAndModules,
  resolveUserLocationScope,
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

  const adminExplicitAll = { role: 'Admin' as const, permission: 'Full Access' as const, location: 'ALL' };
  assert.equal(isGlobalLocationAccess(adminExplicitAll), true);

  const adminBlank = { role: 'Admin' as const, permission: 'Full Access' as const, location: '' };
  assert.equal(isGlobalLocationAccess(adminBlank), false);

  const adminReadOnly = { role: 'Admin' as const, permission: 'Read Only' as const, location: 'LOC-001' };
  assert.equal(isGlobalLocationAccess(adminReadOnly), false);
  assert.equal(isReadOnlyUser(adminReadOnly), true);
  assert.equal(canUserManageUsers(adminReadOnly), false);
  assert.equal(canUserAccessModule(adminReadOnly, 'reports', 'read'), true);
  assert.equal(canUserAccessModule(adminReadOnly, 'inwards', 'write'), false);

  const officer = { role: 'Store Officer' as const, permission: 'Full Access' as const, location: 'LOC-001' };
  assert.equal(isGlobalLocationAccess(officer), false);
  assert.equal(canUserManageUsers(officer), false);
  assert.equal(canUserAccessModule(officer, 'inwards', 'write'), true);
  assert.equal(canUserAccessModule(officer, 'users', 'read'), false);

  const viewer = { role: 'Viewer' as const, permission: 'Full Access' as const, location: 'LOC-001' };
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

test('matchesAssignedLocation enforces Location ID as primary identifier and ignores Location Name', () => {
  const dir = [
    { locationId: 'LOC-001', locationCode: 'KOL-HQ', locationName: 'Kolkata Head Office', activeStatus: 'Active' },
    { locationId: 'LOC-002', locationCode: 'DEL-REG', locationName: 'Delhi Regional Store', activeStatus: 'Active' },
    { locationId: 'LOC-003', locationCode: 'OLD-ST', locationName: 'Closed Store', activeStatus: 'Inactive' },
  ];
  assert.equal(matchesAssignedLocation('All Locations', 'LOC-001', 'Kolkata Head Office', dir), true);
  assert.equal(matchesAssignedLocation('ALL', 'LOC-002', 'Delhi Regional Store', dir), true);
  assert.equal(matchesAssignedLocation('LOC-001', 'LOC-001', 'Kolkata Head Office', dir), true);
  assert.equal(matchesAssignedLocation('loc-001', 'LOC-001', 'Different Name', dir), true);
  assert.equal(matchesAssignedLocation('Kolkata Head Office', 'LOC-001', 'Kolkata Head Office', dir), false);
  assert.equal(matchesAssignedLocation('KOL-HQ', 'LOC-001', 'Kolkata Head Office', dir), false);
  assert.equal(matchesAssignedLocation('LOC-001', '', 'Kolkata Head Office', dir), false);
  assert.equal(matchesAssignedLocation('LOC-001', 'LOC-002', 'Kolkata Head Office', dir), false);
  assert.equal(matchesAssignedLocation('LOC-001, LOC-002', 'LOC-002', '', dir), true);
  assert.equal(matchesAssignedLocation('LOC-003', 'LOC-003', 'Closed Store', dir), false);
  assert.equal(matchesAssignedLocation('', 'LOC-001', 'Kolkata Head Office', dir), false);
});

test('resolveUserLocationScope validates Location IDs against Location Master and blocks blank/ALL for non-admin', () => {
  const dir = [
    { locationId: 'LOC-001', locationCode: 'KOL-HQ', locationName: 'Kolkata Head Office', activeStatus: 'Active' },
    { locationId: 'LOC-002', locationCode: 'DEL-REG', locationName: 'Delhi Regional Store', activeStatus: 'Active' },
    { locationId: 'LOC-003', locationCode: 'OLD-ST', locationName: 'Closed Store', activeStatus: 'Inactive' },
  ];

  // Blank Admin is DENIED (never auto-grants All Locations)
  const blankAdminScope = resolveUserLocationScope(
    { role: 'Admin', permission: 'Full Access', location: '' },
    dir,
  );
  assert.equal(blankAdminScope.hasValidLocation, false);
  assert.equal(blankAdminScope.isAllLocations, false);

  // Explicit ALL for Admin + Full Access works
  const allAdminScope = resolveUserLocationScope(
    { role: 'Admin', permission: 'Full Access', location: 'ALL' },
    dir,
  );
  assert.equal(allAdminScope.isAllLocations, true);
  assert.equal(allAdminScope.hasValidLocation, true);
  assert.equal(isLocationIdAuthorized(allAdminScope, 'LOC-002'), true);

  // Non-admin with ALL is denied
  const nonAdminAllScope = resolveUserLocationScope(
    { role: 'Store Officer', permission: 'Full Access', location: 'ALL' },
    dir,
  );
  assert.equal(nonAdminAllScope.hasValidLocation, false);
  assert.deepEqual(nonAdminAllScope.invalidTokens, ['ALL']);

  // Name-only or inactive ID is rejected
  const nameOnlyScope = resolveUserLocationScope(
    { role: 'Store Officer', permission: 'Full Access', location: 'Kolkata Head Office' },
    dir,
  );
  assert.equal(nameOnlyScope.hasValidLocation, false);
  assert.deepEqual(nameOnlyScope.invalidTokens, ['Kolkata Head Office']);

  const inactiveScope = resolveUserLocationScope(
    { role: 'Store Officer', permission: 'Full Access', location: 'LOC-003' },
    dir,
  );
  assert.equal(inactiveScope.hasValidLocation, false);

  // Single valid ID authorizes only that ID and filters dropdown locations
  const singleScope = resolveUserLocationScope(
    { role: 'Store Officer', permission: 'Full Access', location: 'loc-001' },
    dir,
  );
  assert.equal(singleScope.hasValidLocation, true);
  assert.deepEqual(singleScope.locationIds, ['LOC-001']);
  assert.equal(isLocationIdAuthorized(singleScope, 'LOC-001'), true);
  assert.equal(isLocationIdAuthorized(singleScope, 'LOC-002'), false);
  assert.equal(isLocationIdAuthorized(singleScope, ''), false);
  assert.deepEqual(
    filterAuthorizedLocations(dir, singleScope, { activeOnly: true }).map((l) => l.locationId),
    ['LOC-001'],
  );
});

test('aggregateActiveUserLocations merges multiple active rows for same email and skips inactive rows', () => {
  const rows = [
    { email: 'multi@magicbusindia.org', activeStatus: 'Active', location: 'LOC-001' },
    { email: 'MULTI@magicbusindia.org', activeStatus: 'Active', location: 'LOC-002' },
    { email: 'multi@magicbusindia.org', activeStatus: 'Inactive', location: 'LOC-003' },
    { email: 'disabled@magicbusindia.org', activeStatus: 'Inactive', location: 'LOC-001' },
  ];
  const multi = aggregateActiveUserLocations(rows, 'multi@magicbusindia.org');
  assert.equal(multi.activeRows.length, 2);
  assert.equal(multi.combinedLocation, 'LOC-001, LOC-002');
  assert.equal(multi.hasExplicitAll, false);

  const disabled = aggregateActiveUserLocations(rows, 'disabled@magicbusindia.org');
  assert.equal(disabled.activeRows.length, 0);
  assert.equal(disabled.inactiveRows.length, 1);
  assert.equal(disabled.combinedLocation, '');
});
