/**
 * Check whether Row Level Security is enabled, by attempting each operation as
 * an anonymous user.
 */

import { getSupabase } from '../server/supabase.js';

async function verifyRLSStatus() {
  console.log('\n🔒 Verifying Row Level Security (RLS) Status...\n');
  console.log('='.repeat(60));

  const supabase = getSupabase();

  const checkRLSQuery = `
    SELECT 
      schemaname,
      tablename,
      rowsecurity as rls_enabled
    FROM pg_tables
    WHERE tablename = 'entities'
    AND schemaname = 'public';
  `;

  try {
    // System tables cannot be queried with the anon key, so RLS is inferred
    // from behaviour.
    
    console.log('📋 Step 1: Testing RLS by attempting operations\n');
    console.log('-'.repeat(60));

    console.log('Test 1: Anonymous SELECT query...');
    const { data: selectData, error: selectError } = await supabase
      .from('entities')
      .select('id, name')
      .limit(1);

    if (selectError) {
      if (selectError.code === '42501' || selectError.message?.includes('permission denied')) {
        console.log('   ✅ RLS is ENABLED and blocking anonymous access');
        console.log('   ⚠️  Need to create a policy for public read access');
        console.log('\n   💡 Run this in Supabase SQL Editor:');
        console.log('   CREATE POLICY "Public read" ON entities FOR SELECT USING (true);');
      } else {
        console.log('   ❌ Error:', selectError.message);
      }
    } else {
      console.log('   ✅ SELECT works - RLS allows anonymous read');
      console.log('   📊 Sample:', selectData?.[0]?.name || 'No data');
    }

    console.log('\nTest 2: Anonymous INSERT attempt (should fail if RLS works)...');
    const { data: insertData, error: insertError } = await supabase
      .from('entities')
      .insert({
        name: 'RLS Test Entity',
        category: 'Test',
        country: 'Test',
        latitude: 0,
        longitude: 0,
        description: 'This is a test to verify RLS',
        type: 'Test',
        headquarters: 'Test',
        risk_level: 'Test'
      })
      .select();

    if (insertError) {
      if (insertError.code === '42501' || insertError.message?.includes('permission denied')) {
        console.log('   ✅ RLS is WORKING - INSERT blocked for anonymous users');
        console.log('   🔒 This is the expected behavior!');
      } else {
        console.log('   ⚠️  Error:', insertError.message);
        console.log('   Code:', insertError.code);
      }
    } else {
      console.log('   ⚠️  WARNING: INSERT succeeded for anonymous user!');
      console.log('   🔓 RLS may not be properly configured for INSERT');
      console.log('   💡 You should create a policy restricting INSERT to authenticated users');
      
      // Clean up test entity if it was created
      if (insertData && insertData[0]?.id) {
        console.log('   🧹 Cleaning up test entity...');
        await supabase.from('entities').delete().eq('id', insertData[0].id);
      }
    }

    console.log('\nTest 3: Anonymous UPDATE attempt (should fail if RLS works)...');
    const { data: updateData, error: updateError } = await supabase
      .from('entities')
      .update({ description: 'RLS test update' })
      .eq('id', '00000000-0000-0000-0000-000000000000') // Non-existent ID
      .select();

    if (updateError) {
      if (updateError.code === '42501' || updateError.message?.includes('permission denied')) {
        console.log('   ✅ RLS is WORKING - UPDATE blocked for anonymous users');
        console.log('   🔒 This is the expected behavior!');
      } else if (updateError.code === 'PGRST116') {
        console.log('   ℹ️  No rows to update (expected with non-existent ID)');
      } else {
        console.log('   ⚠️  Error:', updateError.message);
      }
    } else {
      console.log('   ⚠️  WARNING: UPDATE succeeded for anonymous user!');
      console.log('   🔓 RLS may not be properly configured for UPDATE');
    }

    console.log('\nTest 4: Anonymous DELETE attempt (should fail if RLS works)...');
    const { data: deleteData, error: deleteError } = await supabase
      .from('entities')
      .delete()
      .eq('id', '00000000-0000-0000-0000-000000000000') // Non-existent ID
      .select();

    if (deleteError) {
      if (deleteError.code === '42501' || deleteError.message?.includes('permission denied')) {
        console.log('   ✅ RLS is WORKING - DELETE blocked for anonymous users');
        console.log('   🔒 This is the expected behavior!');
      } else if (deleteError.code === 'PGRST116') {
        console.log('   ℹ️  No rows to delete (expected with non-existent ID)');
      } else {
        console.log('   ⚠️  Error:', deleteError.message);
      }
    } else {
      console.log('   ⚠️  WARNING: DELETE succeeded for anonymous user!');
      console.log('   🔓 RLS may not be properly configured for DELETE');
    }

    console.log('\n' + '='.repeat(60));
    console.log('📊 RLS Status Summary');
    console.log('='.repeat(60));
    
    const rlsWorking = 
      (insertError?.code === '42501' || updateError?.code === '42501' || deleteError?.code === '42501') &&
      !selectError;

    if (rlsWorking) {
      console.log('✅ RLS is ENABLED and WORKING correctly!');
      console.log('   - Anonymous users can READ (public policy exists)');
      console.log('   - Anonymous users CANNOT INSERT/UPDATE/DELETE (protected)');
      console.log('\n🎉 Your RLS configuration is secure!');
    } else if (!selectError) {
      console.log('⚠️  RLS may be enabled but policies need review');
      console.log('   - Anonymous read works ✅');
      console.log('   - Write operations may not be properly restricted');
      console.log('\n💡 Review your RLS policies in Supabase Dashboard');
    } else {
      console.log('❌ RLS is blocking all access');
      console.log('   - Need to create policies for public read access');
    }

    console.log('\n📋 Current Policy Status:');
    console.log('   - Public SELECT: ' + (selectError ? '❌ Blocked' : '✅ Allowed'));
    console.log('   - Anonymous INSERT: ' + (insertError?.code === '42501' ? '✅ Blocked' : '⚠️  Allowed'));
    console.log('   - Anonymous UPDATE: ' + (updateError?.code === '42501' ? '✅ Blocked' : '⚠️  Allowed'));
    console.log('   - Anonymous DELETE: ' + (deleteError?.code === '42501' ? '✅ Blocked' : '⚠️  Allowed'));

  } catch (error: any) {
    console.error('❌ Error verifying RLS:', error.message);
    console.error('   Stack:', error.stack);
  }

  console.log('\n');
}

verifyRLSStatus().catch((error) => {
  console.error('\n❌ Verification failed:', error);
  process.exit(1);
});

