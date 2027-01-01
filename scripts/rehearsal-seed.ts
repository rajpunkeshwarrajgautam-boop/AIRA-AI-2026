import knex from 'knex';

const DATABASE_URL = 'postgres://aira:aira@localhost:5433/aira_rehearsal';

/**
 * Reject production and staging database connections before any write.
 * This script must only ever run against isolated rehearsal databases.
 */
function rejectProductionAndStaging(connStr: string): void {
  if (!connStr || typeof connStr !== 'string') {
    throw new Error('[SAFETY_BLOCK] DATABASE_URL is missing or empty.');
  }

  let parsed: URL;
  try {
    parsed = new URL(connStr);
  } catch {
    throw new Error('[SAFETY_BLOCK] DATABASE_URL is not a valid parseable PostgreSQL URL.');
  }

  const host = parsed.hostname.toLowerCase();
  const endpointPrefix = host.split('.')[0].replace('-pooler', '');

  // Production Neon endpoint
  if (endpointPrefix === 'ep-withered-art-b36ox90b' || host.includes('old-sky-50952395')) {
    throw new Error(`[SAFETY_BLOCK] Refusing to connect to production Neon endpoint "${host}". This script only targets isolated rehearsal databases.`);
  }

  // Staging Neon endpoint
  if (endpointPrefix === 'ep-shiny-bird-b3xundyt' || host.includes('mute-frost-50372225')) {
    throw new Error(`[SAFETY_BLOCK] Refusing to connect to staging Neon endpoint "${host}". This script only targets isolated rehearsal databases.`);
  }

  // Must be local/container host for rehearsal
  const isLocal = host === '127.0.0.1' || host === 'localhost' || host === 'postgres';
  if (!isLocal) {
    throw new Error(`[SAFETY_BLOCK] Unrecognized host "${host}". This script only targets isolated rehearsal databases (localhost/127.0.0.1/postgres).`);
  }
}

const db = knex({
  client: 'pg',
  connection: DATABASE_URL,
  ssl: false,
  pool: { min: 0, max: 5 },
});

const now = Date.now();

async function main() {
  try {
    // Safety: reject production/staging databases before any write
    rejectProductionAndStaging(DATABASE_URL);

    console.log('=== Populating Synthetic Test Data ===\n');

    // Users already exist (3 rows verified); reference their IDs
    console.log('Verifying existing users...');
    const existingUsers = await db('users').select('id', 'email');
    console.log(`  Existing users: ${existingUsers.length}`);
    const userIds = existingUsers.map(u => u.id);
    console.log(`  User IDs: ${userIds.join(', ')}`);

    // 2. Billing customers (from migration 020)
    // Columns: id, principal_id, email, name, default_currency, country_code, ...
    console.log('Inserting billing customers...');
    await db('billing_customers').insert([
      { id: 'cust-001', principal_id: 'user-001', email: 'alice@example.com', name: 'Acme Corp', default_currency: 'INR', country_code: 'IN', created_at: now, updated_at: now },
      { id: 'cust-002', principal_id: 'user-002', email: 'bob@example.com', name: 'Globex Inc', default_currency: 'INR', country_code: 'IN', created_at: now, updated_at: now },
    ]);
    const custCount = await db('billing_customers').count('* as count').first();
    console.log(`  Billing customers: ${custCount?.count}`);

    // 3. Subscriptions (from migration 020)
    // Columns: id, customer_id, plan_id, price_id, status, gateway, currency, amount_minor_units, current_period_start, current_period_end, ...
    // Migration 034 preflight: at most one active subscription per customer.
    console.log('Inserting subscriptions...');
    await db('subscriptions').insert([
      { id: 'sub-001', customer_id: 'cust-001', plan_id: 'pro', price_id: 'price_pro_inr', status: 'active', gateway: 'cashfree', currency: 'INR', amount_minor_units: 99900, current_period_start: now, current_period_end: now + 2592000000, created_at: now, updated_at: now },
      { id: 'sub-002', customer_id: 'cust-002', plan_id: 'free', price_id: 'price_free_inr', status: 'cancelled', gateway: 'manual_grant', currency: 'INR', amount_minor_units: 0, current_period_start: now, current_period_end: now + 2592000000, created_at: now, updated_at: now },
    ]);
    const subCount = await db('subscriptions').count('* as count').first();
    console.log(`  Subscriptions: ${subCount?.count}`);

    // 4. Insert a workflow definition (required FK target for workflow_runs)
    console.log('Inserting workflow definition...');
    await db('workflow_definitions').insert([
      { id: 'wfdef-001', version: 1, name: 'Standard Onboarding', description: 'Default onboarding workflow', principal_id: 'user-001', input_schema: '{}', steps: '[]', execution_policy: '{}', output_schema: '{}', created_at: now, updated_at: now },
    ]);

    // 5. Runs (columns use camelCase: createdAt, updatedAt; principal_id, session_id, prompt, status, state required)
    console.log('Inserting runs...');
    await db('runs').insert([
      { id: 'run-001', agent_id: null, prompt: 'Hello world', status: 'completed', state: 'completed', createdAt: now, updatedAt: now, principal_id: 'user-001', session_id: 'sess-001', content: null },
      { id: 'run-002', agent_id: null, prompt: 'Billing question', status: 'running', state: 'running', createdAt: now, updatedAt: now, principal_id: 'user-002', session_id: 'sess-002', content: null },
      { id: 'run-003', agent_id: null, prompt: 'Feature request', status: 'pending', state: 'pending', createdAt: now, updatedAt: now, principal_id: 'user-003', session_id: 'sess-003', content: null },
    ]);
    const runCount = await db('runs').count('* as count').first();
    console.log(`  Runs: ${runCount?.count}`);

    // 6. Conversations (principal_id not user_id; client_id required)
    console.log('Inserting conversations...');
    await db('conversations').insert([
      { id: 'conv-001', principal_id: 'user-001', title: 'Project Discussion', client_id: 'client-conv-001', created_at: now, updated_at: now },
      { id: 'conv-002', principal_id: 'user-001', title: 'Billing Inquiry', client_id: 'client-conv-002', created_at: now, updated_at: now },
      { id: 'conv-003', principal_id: 'user-002', title: 'Technical Support', client_id: 'client-conv-003', created_at: now, updated_at: now },
      { id: 'conv-004', principal_id: 'user-003', title: 'Onboarding', client_id: 'client-conv-004', created_at: now, updated_at: now },
      { id: 'conv-005', principal_id: 'user-003', title: 'Feature Request', client_id: 'client-conv-005', created_at: now, updated_at: now },
    ]);
    const convCount = await db('conversations').count('* as count').first();
    console.log(`  Conversations: ${convCount?.count}`);

    // 7. Conversation messages (principal_id and client_message_id required)
    console.log('Inserting conversation messages...');
    await db('conversation_messages').insert([
      { id: 'msg-001', conversation_id: 'conv-001', principal_id: 'user-001', client_message_id: 'client-msg-001', role: 'user', content: 'Hello', created_at: now, updated_at: now },
      { id: 'msg-002', conversation_id: 'conv-001', principal_id: 'user-001', client_message_id: 'client-msg-002', role: 'assistant', content: 'Hi there!', created_at: now, updated_at: now },
      { id: 'msg-003', conversation_id: 'conv-002', principal_id: 'user-001', client_message_id: 'client-msg-003', role: 'user', content: 'Invoice question', created_at: now, updated_at: now },
    ]);
    const msgCount = await db('conversation_messages').count('* as count').first();
    console.log(`  Messages: ${msgCount?.count}`);

    // 8. Workflow runs (session_id required; workflow_id and run_id are FKs)
    console.log('Inserting workflow runs...');
    await db('workflow_runs').insert([
      { id: 'wf-001', workflow_id: 'wfdef-001', run_id: 'run-001', principal_id: 'user-001', session_id: 'sess-wf-001', state: 'COMPLETED', step_states: '{}', step_outputs: '{}', step_attempts: '{}', created_at: now, updated_at: now },
      { id: 'wf-002', workflow_id: 'wfdef-001', run_id: 'run-002', principal_id: 'user-002', session_id: 'sess-wf-002', state: 'RUNNING', step_states: '{}', step_outputs: '{}', step_attempts: '{}', created_at: now, updated_at: now },
      { id: 'wf-003', workflow_id: 'wfdef-001', run_id: 'run-003', principal_id: 'user-003', session_id: 'sess-wf-003', state: 'PENDING', step_states: '{}', step_outputs: '{}', step_attempts: '{}', created_at: now, updated_at: now },
    ]);
    const wfCount = await db('workflow_runs').count('* as count').first();
    console.log(`  Workflow runs: ${wfCount?.count}`);

    // 9. Credit accounts (customer_id not user_id; balance_credits not balance_minor_units)
    console.log('Inserting credit accounts...');
    await db('credit_accounts').insert([
      { id: 'ca-001', customer_id: 'cust-001', balance_credits: 50000, reserved_credits: 0, lifetime_granted_credits: 50000, lifetime_spent_credits: 0, created_at: now, updated_at: now },
      { id: 'ca-002', customer_id: 'cust-002', balance_credits: 0, reserved_credits: 0, lifetime_granted_credits: 0, lifetime_spent_credits: 0, created_at: now, updated_at: now },
    ]);
    const caCount = await db('credit_accounts').count('* as count').first();
    console.log(`  Credit accounts: ${caCount?.count}`);

    // 10. OAuth accounts (provider_account_id not provider_user_id)
    console.log('Inserting OAuth accounts...');
    await db('oauth_accounts').insert([
      { id: 'oauth-001', user_id: 'user-001', provider: 'google', provider_account_id: 'google-123', email: 'alice@example.com', profile_data: '{}', created_at: now, updated_at: now },
    ]);
    const oauthCount = await db('oauth_accounts').count('* as count').first();
    console.log(`  OAuth accounts: ${oauthCount?.count}`);

    // 11. Payment gateway events (event_id unique required; signature_valid, processed required)
    console.log('Inserting payment gateway events...');
    await db('payment_gateway_events').insert([
      { id: 'pge-001', gateway: 'cashfree', event_id: 'evt_cashfree_001', event_type: 'payment.captured', signature_valid: true, processed: false, payload: '{}', created_at: now },
    ]);
    const pgeCount = await db('payment_gateway_events').count('* as count').first();
    console.log(`  Payment gateway events: ${pgeCount?.count}`);

    console.log('\n=== Synthetic data population complete ===');

    // Summary
    console.log('\n=== Record Count Summary ===');
    const tables = ['users', 'billing_customers', 'subscriptions', 'conversations', 'conversation_messages', 'workflow_runs', 'runs', 'credit_accounts', 'oauth_accounts', 'payment_gateway_events', 'workflow_definitions'];
    for (const table of tables) {
      try {
        const row = await db(table).count('* as count').first();
        console.log(`  ${table}: ${row?.count}`);
      } catch (e) {
        console.log(`  ${table}: ERROR - ${e.message}`);
      }
    }

  } catch (error) {
    console.error('DATA POPULATION FAILED:', error.message);
    process.exit(1);
  } finally {
    await db.destroy();
  }
}

main();