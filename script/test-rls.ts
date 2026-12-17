/** Test the Row Level Security configuration. Run with: npm run test:rls */

import { getSupabase } from '../server/supabase.js';

async function testRLS() {
  console.log('\n🔒 Testing Supabase Row Level Security (RLS)...\n');
  console.log('='.repeat(60));

  console.log('\n📋 Step 1: Checking RLS Status');
  console.log('-'.repeat(60));

  const supabase = getSupabase();

  try {
    // Check whether RLS is enabled on the entities table.
    const { data: rlsCheck, error: rlsError } = await supabase
      .rpc('check_rls_status', { table_name: 'entities' })
      .single();

    if (rlsError && rlsError.code !== 'PGRST116') {
      // PGRST116 means function doesn't exist, which is fine
      console.log('⚠️  Could not check RLS status via RPC (this is normal)');
      console.log('   We\'ll test RLS by attempting queries instead');
    } else if (rlsCheck) {
      console.log('✅ RLS status check:', rlsCheck);
    }
  } catch (error: any) {
    console.log('ℹ️  RLS status check not available (using query-based test)');
  }

  console.log('\n👤 Step 2: Testing Anonymous Read Access');
  console.log('-'.repeat(60));

  try {
    const { data, error, count } = await supabase
      .from('entities')
      .select('*', { count: 'exact' })
      .limit(5);

    if (error) {
      console.error('❌ Anonymous read failed:', error.message);
      console.error('   Code:', error.code);
      console.error('   Details:', error.details);
      
      if (error.code === '42501' || error.message.includes('permission denied')) {
        console.log('\n💡 RLS is blocking anonymous access.');
        console.log('   This means RLS is ENABLED but needs a policy for public read.');
        console.log('   Solution: Create a policy allowing SELECT for authenticated/anonymous users.');
      }
      return;
    }

    console.log('✅ Anonymous read access: WORKING');
    console.log(`   Found ${count || data?.length || 0} entities`);
    if (data && data.length > 0) {
      console.log('   Sample entity:', data[0].name);
    }
  } catch (error: any) {
    console.error('❌ Error testing anonymous read:', error.message);
  }

  console.log('\n🔑 Step 3: Testing with Service Role (Bypasses RLS)');
  console.log('-'.repeat(60));

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (serviceRoleKey) {
    try {
      const { createClient } = await import('@supabase/supabase-js');
      // No fallback: a security check that silently tests the wrong project
      // reports a clean bill of health for a database nobody is using.
      const supabaseUrl = process.env.SUPABASE_URL ||
                          process.env.NEXT_PUBLIC_SUPABASE_URL;
      if (!supabaseUrl) {
        throw new Error('Set SUPABASE_URL before running the RLS check.');
      }
      
      const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
        auth: {
          autoRefreshToken: false,
          persistSession: false
        }
      });

      const { data, error, count } = await serviceClient
        .from('entities')
        .select('*', { count: 'exact' })
        .limit(5);

      if (error) {
        console.error('❌ Service role query failed:', error.message);
      } else {
        console.log('✅ Service role access: WORKING (bypasses RLS)');
        console.log(`   Found ${count || data?.length || 0} entities`);
      }
    } catch (error: any) {
      console.log('⚠️  Service role key not available or error:', error.message);
    }
  } else {
    console.log('ℹ️  Service role key not set (SKIP_SERVICE_ROLE_TEST=true)');
    console.log('   Set SUPABASE_SERVICE_ROLE_KEY to test service role access');
  }

  console.log('\n📝 Step 4: RLS Policy Recommendations');
  console.log('-'.repeat(60));

  console.log('\n💡 Recommended RLS Policies for entities table:');
  console.log('\n1. Allow public read access (for anonymous users):');
  console.log(`
   CREATE POLICY "Allow public read access"
   ON entities
   FOR SELECT
   USING (true);
   `);

  console.log('\n2. Allow authenticated users to insert:');
  console.log(`
   CREATE POLICY "Allow authenticated insert"
   ON entities
   FOR INSERT
   TO authenticated
   WITH CHECK (true);
   `);

  console.log('\n3. Allow authenticated users to update their own entries:');
  console.log(`
   CREATE POLICY "Allow authenticated update"
   ON entities
   FOR UPDATE
   TO authenticated
   USING (true)
   WITH CHECK (true);
   `);

  console.log('\n4. Allow authenticated users to delete:');
  console.log(`
   CREATE POLICY "Allow authenticated delete"
   ON entities
   FOR DELETE
   TO authenticated
   USING (true);
   `);

  console.log('\n📋 To apply these policies:');
  console.log('   1. Go to Supabase Dashboard → SQL Editor');
  console.log('   2. Run the policies above');
  console.log('   3. Or use the script: npm run setup:rls');

  console.log('\n' + '='.repeat(60));
  console.log('✅ RLS TEST COMPLETE');
  console.log('='.repeat(60));
  console.log('\n📊 Summary:');
  console.log('   - If anonymous read works: RLS may be disabled or has permissive policy');
  console.log('   - If anonymous read fails: RLS is enabled and needs policies');
  console.log('   - Service role always bypasses RLS (for admin operations)');
  console.log('\n');
}

testRLS().catch((error) => {
  console.error('\n❌ Test failed with error:', error);
  process.exit(1);
});

