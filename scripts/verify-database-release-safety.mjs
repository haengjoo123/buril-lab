import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const defaultRepoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))

export const BASELINE_FILE = '20260824000000_production_baseline.sql'
export const BASELINE_VERSION = '20260824000000'
export const EXPECTED_BASELINE_SHA256 = '4dff32df8daae096e55136010872f58f5d5b9b2e345576e5a3a3b915beb28821'
export const EXPECTED_LEGACY_ARCHIVE_SHA256 = 'e941ec312dc16580124e9112778aeb9304431659af785eda4dcbf66b5e0f558c'
export const EXPECTED_LEGACY_SQL_COUNT = 50
export const EXPECTED_PUBLIC_TABLE_COUNT = 49
export const EXPECTED_REMOTE_HISTORY_COUNT = 89
export const EXPECTED_REMOTE_HISTORY_SHA256 = 'ff169071822bd12de18c5485473e000aa50ad092ec6544fab25d045a471b113b'
export const EXPECTED_SNAPSHOT_ROW_COUNT = 118
export const EXPECTED_SNAPSHOT_SHA256 = 'c72f031e8d459e2db425352d9f97daadecada97e3f0c57060fe2b57217a964d6'
export const EXPECTED_LOCAL_ONLY_WITHOUT_SQL = ['20260823163832']
export const EXPECTED_LEGACY_TESTS = [
  'baseline_permissions_ops11.sql',
  'ops5_expand_permissions.sql',
  'cabinet_state_atomic.sql',
  'reagent_date_tracking.sql',
  'search_batch_intelligence.sql',
  'waste_disposal_v2_inventory_disposal.sql',
  'waste_disposal_v2_inventory_move.sql',
  'waste_disposal_v2_inventory_usage.sql',
  'waste_disposal_v2_policy.sql',
  'waste_disposal_v2_verification.sql',
]
export const EXPECTED_HISTORICAL_PERMISSION_TEST_SHA256 = 'f341d11116a688e1b1879edd7db7c533590748ff228542d172516a178def99f2'
export const EXPECTED_PERMISSION_TEST_SHA256 = 'e390c13c8d4702ad7f2ac43d6f145c496f7a31b088760084cbc1da1fa881f01c'
const LAB_CABINET_SQL = 'lab_membership_and_cabinet_access.sql'
const ACCESS_HARDENING_SQL = 'security_access_hardening.sql'
export const EXPECTED_INCREMENTAL_MIGRATIONS = Object.freeze({
  [`20261217175342_${ACCESS_HARDENING_SQL}`]: 'fb5825010260ca39736f124ff2c152dc05fb8c4115efe1c43f034f375bd30f53',
  [`20261212171142_${LAB_CABINET_SQL}`]: 'db041cd464ee7feffb50c358333db22c99ba7e36c673df6d1e4faf6b410473fe',
  '20261212145939_cabinet_shelf_heights.sql': '3aa4fe655716b1e7eaa69b448bc8384f006eca3e39df95800e0900d1111ea11f',
  '20261212092354_cabinet_model_catalog.sql': '98a88bfdbcce83cb4c88cd8649ca6e600e36446c3534d166e33b1aae82f26e00',
  '20261127090000_lab_tools_usage_and_purge.sql': 'ee7a19b9efcadb0614fefd1a8e8244ccd1204ad140cf4ae4eeca64d72bce31c7',
  '20261127080000_agent_query_events.sql': 'bbe79ee8352a4167d029f06307c1d1cda35ac3a94650e38a80a3d7f8c4de953e',
  '20261116100000_cabinet_locked.sql': '44e305697f112c01f019393ef0a076fc3a5c4fb0758361d413416bf63f3f7ab4',
  '20261116090000_regulation_source_cache.sql': '37aea6d0bfba877c617c146be2a9d40891d74994e1118448cd6710f6bd206e13',
  '20261115120000_ai_incompatibility_review_candidates.sql': '52cc01d0f35bca3cf71cbdb38b69af1ee177d9804d752643d5cf425289a72106',
  '20261115130000_review_candidate_refresh_keeps_ai_evidence.sql': '04115cf2324d4f12232a0f3c223ecdf85333d8071eba5e922d4ce8827ae6fd5d',
  '20261115110000_ai_alias_form_choice_guard.sql': 'a09f14ad317fa17628c93767337cd59a6cf60f32dd384b5fafd17495b2e443ad',
  '20261115100100_ai_alias_bulk_promotion.sql': 'd305786a2d55c4b0c32ea04331e63424fe1e3757147f72d8b0b4c29b8f4fcdb5',
  '20261115100000_reagent_reference_drafts.sql': 'd6d88238b9aab2b71cd29948c2f5486b7754138db964a0d95b670057283b659d',
  '20261115090000_inventory_purchase_requests.sql': 'a1d1a867fc6074d236cb651d9dd67ac22b1d35264264fe1deeeda42c9382138e',
  '20261114090000_inventory_sds_documents.sql': '9d080abbbb1d6d351e471663cb7886d1bce3f4e9a3854354b2439300fbc97e61',
  '20261113100000_lab_daily_inspections.sql': 'cc225a2d614950b9553f025a23ecad86cf61fa71dda4a88eb090af624a0a1f12',
  '20261113090000_waste_container_pickup_requests.sql': '6ffee92bffa35e5c489de9653ea40c9b7c682cba8dfb308da4980d2d9823998c',
  '20261109013830_tool_table_service_grants.sql': 'df3560ff8abd30f1635d170d4ea4fef90b78fa1f163e4b1f5519321d46e73759',
  '20261109011725_personal_lab_tools.sql': '8f1f6f2869d9fe5f76fcb14a8e36d8d885a11dbeacec9c7de38c3bb6dbd79986',
  '20261109011747_tool_images_account_deletion.sql': '9d2f1ef262f4aeab6e52d9ffe54de3dd2063e9bf56566598abaa8021c983e2ac',
  '20261106100000_lab_admin_action_audit_v1.sql': 'a0b7453938b7c00b48fd904578e7a7ac2cf3b76112242b243509d3066a866404',
  '20261106090000_admin_kpis_v1.sql': '9db13bebb794e13808465d7a8b93589af8297ec7402e5b1d8f82514356c0c091',
  '20261021100000_waste_server_analyzer_parity.sql': '5247ffb34e7badd5cf013055dcdbe45eed1e23ca514577cbc36a92ecf9d4828c',
  '20261021090000_waste_cyanide_unification.sql': 'c5ec739b9d3a5399cbc3bc5b1c84f580d3a32b0a176f12e2ae1902d52051cf6a',
  '20261020100000_waste_special_hazard_flag_parity.sql': '37ece9c1ba9a16b1e3e1e08f610846ac995e251f23e41c45da2d2d99877fdaa1',
  '20261020090000_waste_fatal_toxicity_dilution.sql': 'b19f556f37ce481f15c5cdde38e06cf7287899c4ea032fbf9ec28a61f03ef2af',
  '20261017090000_waste_containers.sql': '606bc7c02f8af2fe96367435d37384639d508c3ec03e1aefd895bb27f0a04658',
  '20261014080315_cabinet_allow_nonspatial_saves.sql': '7759d254fef093452b9b7889d8ddfa5e420f242a93aee51fa019837a316cf619',
  '20261014081429_cabinet_restore_nearest_space.sql': '1b236b4aff38fabf2127869da619ded2254b07fb2c8a781bdc3e5329d0abb9db',
  '20261002010000_inventory_import_service_grants.sql': 'bdaf72cbf2d00c216690f717d34b3bc682894dc46bf9b5bb2bc58f81799005a7',
  '20261002000000_cabinet_trash_and_revision.sql': '5b433ab9c36944ebae3de6748f8cfa204093d978740a16427624980c2e70e2d7',
  '20260922010000_inventory_import_v2.sql': '93cf5cd008146a6d9b0e16b4d2f5d11fbdfa32fc0d2d12288cf96451f8248808',
  '20260903162850_ops5_expand_server_join.sql': '09c9aeb92e2b5745ce69b8acc0b0c754cae4ca30bf735f6c5ba1f57aa584bc1b',
  '20260904020000_ops6_private_cabinet_photos_expand.sql': 'a5c63cb5342e58aa0bd1555713ecad98e20d22bf3b82e2bd3d39d9104d07d4c8',
  '20260904021000_ops6_private_cabinet_photos_switch.sql': 'd153d1e380ea87613cf4f228b06823f4c46387e08346e5ce68f721d3cdd5a63d',
  '20260904030000_ops7_contract_legacy_join_audit.sql': '073927a0689e3cfd11e93ebcb47a3bd2ba828625553adc6389806a94e554951e',
  '20260904040000_ops8_lab_password_policy.sql': '3f7210de31759efc6179ee712616a9dbb89b0f34e366f3c86eb951d0baca0f18',
  '20260904050000_ops9_deletion_jobs.sql': 'cee5a601083e84b127181751fd9cb978dc71dd52c0058d39a6de7728aa9013f9',
  '20260904060000_ops10_operator_roles_mfa.sql': 'c74fcb093c2c456c90303ecef2dedd331310a44cc126558a62a71331cac9af22',
  '20260904070000_ops11_deletion_worker.sql': '6e476e51dc55ed168fb51d590143ad7b752c74d937235bc4a248821a37c0e26c',
})
export const EXPECTED_ACTIVE_PERMISSION_TESTS = Object.freeze({
  [ACCESS_HARDENING_SQL]: '12f980e5355c81f837b0f0cca98cadbd0eaab3ace6c9d4cc238ea008a692e6b7',
  [LAB_CABINET_SQL]: 'f1091f681ecf8068d9498731c968d3ca3ad42dd0be7b65f786196ab6c2ee6b10',
  'agent_query_events_behavior.sql': 'f5b4374468e88e61412fffc962e26a2106ba0118866f9a31f3dca750bd445151',
  'ai_incompatibility_candidates_behavior.sql': '911ed484a2e162bc6782607a5bc9818fdf6a976cc36836f4a33176f45eb8c674',
  'ai_reagent_reference_drafts_behavior.sql': '37560fbb26e7c2a072cf5be8e88f02bf2514959e303930786c9ad254c0bcb52e',
  'inventory_purchase_requests_behavior.sql': '0bb30a685d2a1245278f6ffe5771f8001f6fc696a0eec8e197dd7cbfe75bbd8a',
  'inventory_sds_documents_behavior.sql': 'df8b67890f7589012e448f89cb3ad6af1e91bd7b40ca4113fd044210fe9be8dd',
  'lab_daily_inspection_behavior.sql': '0231d3e8d292e5359fd7da184f08c60557f3ac3de399f029d8ded79f09100c48',
  'waste_container_pickup_behavior.sql': 'ea5d64a994d133d93604d6e3afe6afe7b2d66a7d284ef2ecbc997a03e41c74d2',
  'personal_lab_tools_behavior.sql': '91f01bb3b1863c9b582ad90b7ca92d6a565705b68a98be5c3b1151f5d3ba5669',
  'lab_admin_action_audit_behavior.sql': '13aebd30bbb0a9a77f0d5da59accbbc108151911a404ef1e428d4fd4768bd3f3',
  'admin_kpis_behavior.sql': 'ca772110e41e5b47602e4bca45c27b2f4d022a25b4376d2758a26eb02e3dfe6e',
  'waste_server_analyzer_parity_behavior.sql': '9133facba35ee0e7fddf8f7892bb2b733189a9ca4736344c2c5c28c860895210',
  'waste_golden_server_parity.sql': '94ac39bd21c3ba4108ac9d73bab1aba8788dcef552de3a6e3a10c86203991fa4',
  'waste_cyanide_unification_behavior.sql': 'd7a67dd301e4d987b3fe2b85311d9a46a18ed6bba963b37142ebf441b4682b13',
  'waste_special_hazard_flag_parity_behavior.sql': 'd4247db299e9132c0e970fe819f48f51135a3b6e13d913787ef2dfdad5ce6c0b',
  'waste_fatal_toxicity_dilution_behavior.sql': '70da5eb49db4f1763cc021dc0eb770481c1718bbc6471a333e0878f4a2339e51',
  'waste_containers_behavior.sql': 'e3061aa3d4a1148b5dbc265cd2dd086d279c048cc6d99eb98a5edb2ea906809d',
  'inventory_import_behavior.sql': '166c3ef4fed5b3b2d6f45c2fa1b031f45f97567c348b352019f7d2292963fd61',
  'cabinet_trash_behavior.sql': '7a1ebddf59ac8fb9f4a0adb59c18dac40626ce43c6e959725928c4426d44bebb',
  'cabinet_import_permissions.sql': 'fb2b4f00a926a7861774a2ade222425b67d105a0985d0d11f0c6432334db624d',
  'baseline_permissions.sql': EXPECTED_PERMISSION_TEST_SHA256,
  'ops5_expand_permissions.sql': 'a8a08144d8b67c6511b0bfc6b5af9d61c17bda5a5b8620bf3956fe7a4539a75a',
  'ops6_private_photos_permissions.sql': '56be7e3115c21332eb11e25674ef5f6e7498522919c4d091b7e0b12e9d175c48',
  'ops7_contract_permissions.sql': '73cf2ec168ed0f6ec60ead91a901be4f9e39d24de3dba12cf2ff37bd6b75d942',
  'ops8_lab_password_policy.sql': '19ebad4a89d75a9e905cc827e3014db4d0f675130f474550ad2748957ce87733',
  'ops9_deletion_jobs.sql': 'ed2f7fea60791bc25bd2637de5ab318741d41c5b8e6bbf6e0887b97b238f9c3b',
  'ops10_operator_roles_mfa.sql': 'fb41468364973f2171c6c090a4306c7b8f8f4c0382d1ee1817a189e21dfeda7d',
  'ops11_deletion_worker.sql': '3369e23259b8833d6b1884674eba7b7b7f64838aeee3373a6838f37b53161395',
})
export const EXPECTED_CI_MARKER = '{"schema_version":1,"enabled":true,"reset_count":2,"permission_tests":true}'

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function normalizeText(value) {
  return value.replace(/\r\n/g, '\n')
}

function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function migrationFiles(directory) {
  return readdirSync(directory)
    .filter((name) => /^\d{14}_[a-z0-9_]+\.sql$/.test(name))
    .sort()
}

export function snapshotSha256(snapshot) {
  const canonicalLines = [
    String(snapshot.captured_at ?? ''),
    String(snapshot.production_project_ref ?? ''),
    String(snapshot.note ?? ''),
    ...snapshot.migrations.map((row) => [row.local ?? '', row.remote ?? '', row.time ?? ''].join('|')),
  ]
  return sha256(canonicalLines.join('\n'))
}

export function historySha256(versions) {
  return sha256([...new Set(versions)].sort().join('\n'))
}

export function verifyBaselineSql(sql) {
  const normalized = normalizeText(sql)
  assert(
    normalized.startsWith(
      '-- BurilLab production baseline captured 2026-08-24.\n'
      + '-- DO NOT execute this file against the existing production database.\n',
    ),
    'The production execution warning is missing from the baseline header.',
  )
  assert(
    sha256(normalized) === EXPECTED_BASELINE_SHA256,
    'The reviewed production baseline SQL content changed.',
  )

  const publicTables = [...normalized.matchAll(/^CREATE TABLE public\.([a-z_][a-z0-9_]*)/gmi)]
    .map((match) => match[1])
  assert(
    publicTables.length === EXPECTED_PUBLIC_TABLE_COUNT,
    `Expected ${EXPECTED_PUBLIC_TABLE_COUNT} public tables, found ${publicTables.length}.`,
  )
  assert(new Set(publicTables).size === publicTables.length, 'A public table is declared more than once.')
  assert(!/^GRANT [^;]+ ON TABLE public\.[^;]+ TO PUBLIC;/gmi.test(normalized), 'A public table grants privileges to PUBLIC.')

  const roleGrantCounts = { anon: 0, authenticated: 0, service_role: 0 }
  for (const table of publicTables) {
    const escaped = table.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    assert(
      new RegExp(`^ALTER TABLE(?: ONLY)? public\\.${escaped} ENABLE ROW LEVEL SECURITY;$`, 'mi').test(normalized),
      `Public table ${table} does not enable RLS.`,
    )

    let hasExplicitRoleGrant = false
    for (const role of Object.keys(roleGrantCounts)) {
      if (new RegExp(`^GRANT [^;]+ ON TABLE public\\.${escaped} TO ${role};$`, 'mi').test(normalized)) {
        roleGrantCounts[role] += 1
        hasExplicitRoleGrant = true
      }
    }
    assert(hasExplicitRoleGrant, `Public table ${table} has no explicit Data API/server role GRANT.`)
    assert(
      new RegExp(`^GRANT [^;]+ ON TABLE public\\.${escaped} TO service_role;$`, 'mi').test(normalized),
      `Public table ${table} has no explicit service_role GRANT.`,
    )
  }

  const functionHeaders = [...normalized.matchAll(
    /^CREATE FUNCTION (public|private)\.([^\n]+?)[\s\S]*?^    AS \$[^$]*\$/gm,
  )].map((match) => ({
    schema: match[1],
    signature: match[2],
    header: match[0].slice(0, match[0].lastIndexOf('    AS ')),
  }))
  const securityDefiners = functionHeaders.filter(({ header }) => /SECURITY DEFINER/i.test(header))
  for (const definition of securityDefiners) {
    assert(
      /SET search_path TO/i.test(definition.header),
      `SECURITY DEFINER function ${definition.schema}.${definition.signature} has no fixed search_path.`,
    )
  }
  assert(
    !/^GRANT [^;]+ ON FUNCTION public\.[^;]+ TO PUBLIC;/gmi.test(normalized),
    'A public function explicitly grants execution to PUBLIC.',
  )

  for (const prohibited of [
    'manufacturer_sds_records',
    'expiry_notifications',
    'account_deletion_jobs',
    'operator_role_assignments',
    'deletion_maintenance',
  ]) {
    assert(!normalized.includes(prohibited), `Baseline unexpectedly contains deferred object ${prohibited}.`)
  }

  return {
    publicTables: publicTables.length,
    explicitRoleGrants: roleGrantCounts,
    securityDefinerFunctions: securityDefiners.length,
  }
}

export function verifySnapshot(snapshot, legacyVersionsOnDisk) {
  assert(snapshot.migrations.length === EXPECTED_SNAPSHOT_ROW_COUNT, 'Migration evidence row count changed.')
  assert(snapshotSha256(snapshot) === EXPECTED_SNAPSHOT_SHA256, 'Migration evidence snapshot hash changed.')
  assert(/^[a-z]{20}$/.test(String(snapshot.production_project_ref ?? '')), 'Snapshot project ref is invalid.')

  const remoteVersions = snapshot.migrations
    .map((row) => String(row.remote ?? '').trim())
    .filter(Boolean)
  assert(remoteVersions.length === EXPECTED_REMOTE_HISTORY_COUNT, 'Remote migration evidence must contain 89 versions.')
  assert(new Set(remoteVersions).size === remoteVersions.length, 'Remote migration evidence contains duplicates.')
  assert(remoteVersions.every((version) => /^\d{14}$/.test(version)), 'Remote migration evidence contains an invalid version.')
  assert(historySha256(remoteVersions) === EXPECTED_REMOTE_HISTORY_SHA256, 'Remote 89-version history hash changed.')

  const localVersions = snapshot.migrations
    .map((row) => String(row.local ?? '').trim())
    .filter(Boolean)
  const localWithoutSql = [...new Set(localVersions)]
    .filter((version) => !legacyVersionsOnDisk.includes(version))
    .sort()
  assert(
    JSON.stringify(localWithoutSql) === JSON.stringify(EXPECTED_LOCAL_ONLY_WITHOUT_SQL),
    `Unexpected local-only evidence versions without archived SQL: ${localWithoutSql.join(', ')}`,
  )

  return {
    rows: snapshot.migrations.length,
    remoteVersions: remoteVersions.length,
    localEvidenceVersions: localVersions.length,
    localOnlyWithoutSql: localWithoutSql,
  }
}

export function verifyDatabaseReleaseSafety(repoRoot = defaultRepoRoot) {
  const activeDirectory = resolve(repoRoot, 'supabase/migrations')
  const legacyDirectory = resolve(repoRoot, 'supabase/legacy_migrations')
  const activeTestsDirectory = resolve(repoRoot, 'supabase/tests')
  const legacyTestsDirectory = resolve(repoRoot, 'supabase/legacy_tests')
  const deferredDirectory = resolve(repoRoot, 'supabase/deferred_migrations')

  const activeNames = readdirSync(activeDirectory).sort()
  const expectedActiveNames = [BASELINE_FILE, ...Object.keys(EXPECTED_INCREMENTAL_MIGRATIONS), 'README.md'].sort()
  assert(
    JSON.stringify(activeNames) === JSON.stringify(expectedActiveNames),
    `Active migration directory contains unreviewed files: ${activeNames.join(', ')}`,
  )
  assert(!existsSync(deferredDirectory), 'Deferred pilot migrations must not be present in the Prep 1 release slice.')

  const activeTests = readdirSync(activeTestsDirectory).sort()
  assert(
    JSON.stringify(activeTests) === JSON.stringify(Object.keys(EXPECTED_ACTIVE_PERMISSION_TESTS).sort()),
    `Active database test directory contains non-pgTAP files: ${activeTests.join(', ')}`,
  )
  const legacyTests = readdirSync(legacyTestsDirectory)
    .filter((name) => name.endsWith('.sql'))
    .sort()
  assert(
    JSON.stringify(legacyTests) === JSON.stringify([...EXPECTED_LEGACY_TESTS].sort()),
    `Legacy database test archive changed: ${legacyTests.join(', ')}`,
  )

  assert(sha256(normalizeText(readFileSync(resolve(legacyTestsDirectory, 'baseline_permissions_ops11.sql'), 'utf8'))) === EXPECTED_HISTORICAL_PERMISSION_TEST_SHA256, 'Historical Ops11 permission test changed.')

  assert(sha256(normalizeText(readFileSync(resolve(legacyTestsDirectory, 'ops5_expand_permissions.sql'), 'utf8'))) === '183a3a73c23a66b274ac9fd4d4a00cca38a65ba4d1af4d34c901370e919812b3', 'Historical Ops5 permission test changed.')
  const baselineSql = readFileSync(resolve(activeDirectory, BASELINE_FILE), 'utf8')
  const baseline = verifyBaselineSql(baselineSql)
  for (const [name, expectedSha256] of Object.entries(EXPECTED_INCREMENTAL_MIGRATIONS)) {
    const migration = normalizeText(readFileSync(resolve(activeDirectory, name), 'utf8'))
    assert(sha256(migration) === expectedSha256, `Reviewed incremental migration changed: ${name}`)
    assert(/(?:^|\n)begin;\n/i.test(migration), `Incremental migration must start an explicit transaction: ${name}`)
    assert(/\ncommit;\n?$/i.test(migration), `Incremental migration must commit its explicit transaction: ${name}`)
    assert(/set local lock_timeout\s*=\s*'5s';/i.test(migration), `Incremental migration has no 5s lock timeout: ${name}`)
    assert(/set local statement_timeout\s*=\s*'60s';/i.test(migration), `Incremental migration has no 60s statement timeout: ${name}`)
  }

  const legacyFiles = migrationFiles(legacyDirectory)
  assert(legacyFiles.length === EXPECTED_LEGACY_SQL_COUNT, 'Legacy SQL archive file count changed.')
  const legacyArchiveLines = legacyFiles.map((name) => {
    const content = normalizeText(readFileSync(resolve(legacyDirectory, name), 'utf8'))
    return `${name}\0${sha256(content)}`
  })
  assert(
    sha256(legacyArchiveLines.join('\n')) === EXPECTED_LEGACY_ARCHIVE_SHA256,
    'Legacy migration SQL archive content changed.',
  )

  const legacyVersions = legacyFiles.map((name) => name.slice(0, 14))
  const snapshot = JSON.parse(readFileSync(
    resolve(legacyDirectory, 'application-history-before-baseline.json'),
    'utf8',
  ))
  const evidence = verifySnapshot(snapshot, legacyVersions)

  const config = readFileSync(resolve(repoRoot, 'supabase/config.toml'), 'utf8')
  assert(/major_version\s*=\s*17/.test(config), 'Local database major version must match the PG17 baseline.')
  assert(/\[db\.seed\][\s\S]*?enabled\s*=\s*false/.test(config), 'Prep 1 must not seed production-like data.')
  assert(/minimum_password_length\s*=\s*6/.test(config), 'Local account-password length remains separate from the Ops8 shared lab-password policy.')
  assert(!/\[auth\.mfa(?:\.|\])/.test(config), 'MFA configuration belongs to a later gate.')
  assert(!/auto_expose_new_tables\s*=\s*true/.test(config), 'Data API auto-exposure must remain disabled.')

  for (const [name, expectedSha256] of Object.entries(EXPECTED_ACTIVE_PERMISSION_TESTS)) {
    const permissionTest = normalizeText(readFileSync(resolve(activeTestsDirectory, name), 'utf8'))
    assert(sha256(permissionTest) === expectedSha256, `Reviewed permission pgTAP test changed: ${name}`)
    for (const marker of [
      'begin;',
      'create extension if not exists pgtap with schema extensions;',
      'select * from finish();',
      'rollback;',
    ]) {
      assert(permissionTest.includes(marker), `Permission pgTAP contract ${name} is missing: ${marker}`)
    }
    assert(/select plan\(\d+\);/i.test(permissionTest), `Permission pgTAP contract ${name} has no explicit plan.`)
  }

  const ciMarker = normalizeText(readFileSync(resolve(repoRoot, 'supabase/ci-quality.json'), 'utf8')).trim()
  assert(ciMarker === EXPECTED_CI_MARKER, 'Supabase CI opt-in marker differs from the exact Prep 1 contract.')
  const parsedCiMarker = JSON.parse(ciMarker)
  assert(
    JSON.stringify(Object.keys(parsedCiMarker).sort())
      === JSON.stringify(['enabled', 'permission_tests', 'reset_count', 'schema_version'].sort()),
    'Supabase CI opt-in marker fields changed.',
  )

  const repairScript = readFileSync(
    resolve(repoRoot, 'scripts/repair-production-migration-history.ps1'),
    'utf8',
  )
  for (const marker of [
    "[ValidateSet('plan', 'apply', 'restore-legacy')]",
    '$expectedLegacyCount = 89',
    `$expectedLegacyHistorySha256 = '${EXPECTED_REMOTE_HISTORY_SHA256}'`,
    `$expectedSnapshotSha256 = '${EXPECTED_SNAPSHOT_SHA256}'`,
    "$expectedSupabaseCliVersion = '2.115.0'",
    "npx '--no-install'",
    'SUPABASE_DB_PASSWORD',
  ]) {
    assert(repairScript.includes(marker), `Migration-history repair guard is missing: ${marker}`)
  }
  assert(!repairScript.includes("'--password'"), 'Repair must never put the database password in argv.')
  assert(!repairScript.includes("'db', 'push'"), 'Repair must never execute db push.')
  assert(!repairScript.includes("'db', 'reset'"), 'Repair must never execute db reset.')

  return {
    activeMigrations: 1 + Object.keys(EXPECTED_INCREMENTAL_MIGRATIONS).length,
    legacySqlFiles: legacyFiles.length,
    activePgTapTests: activeTests.length,
    legacySqlTests: legacyTests.length,
    baseline,
    evidence,
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : ''
if (import.meta.url === invokedPath) {
  try {
    console.log(JSON.stringify(verifyDatabaseReleaseSafety()))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
