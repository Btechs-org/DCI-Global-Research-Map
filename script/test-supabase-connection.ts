/** Test the Supabase connection. Run with: npm run test:supabase */

import { getSupabase } from '../server/supabase.js';

async function testConnection() {
  console.log('\n🔍 Testing Supabase Connection...\n');
  console.log('='.repeat(50));

  console.log('\n📋 Step 1: Checking Environment Variables');
  console.log('-'.repeat(50));
  
  const envVars = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_KEY: process.env.SUPABASE_KEY,
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_SUPABASE_ANON: process.env.NEXT_PUBLIC_SUPABASE_ANON,
  };

  const hasUrl = !!(envVars.SUPABASE_URL || envVars.NEXT_PUBLIC_SUPABASE_URL);
  const hasKey = !!(envVars.SUPABASE_KEY || envVars.SUPABASE_ANON_KEY || 
                    envVars.NEXT_PUBLIC_SUPABASE_ANON_KEY || envVars.NEXT_PUBLIC_SUPABASE_ANON);

  console.log('SUPABASE_URL:', envVars.SUPABASE_URL ? '✅ Set' : '❌ Missing');
  console.log('NEXT_PUBLIC_SUPABASE_URL:', envVars.NEXT_PUBLIC_SUPABASE_URL ? '✅ Set' : '❌ Missing');
  console.log('SUPABASE_KEY:', envVars.SUPABASE_KEY ? '✅ Set' : '❌ Missing');
  console.log('SUPABASE_ANON_KEY:', envVars.SUPABASE_ANON_KEY ? '✅ Set' : '❌ Missing');
  console.log('NEXT_PUBLIC_SUPABASE_ANON_KEY:', envVars.NEXT_PUBLIC_SUPABASE_ANON_KEY ? '✅ Set' : '❌ Missing');
  console.log('NEXT_PUBLIC_SUPABASE_ANON:', envVars.NEXT_PUBLIC_SUPABASE_ANON ? '✅ Set' : '❌ Missing');

  if (!hasUrl || !hasKey) {
    console.log('\n❌ ERROR: Missing required environment variables!');
    console.log('\n💡 To fix:');
    console.log('   1. Create a .env.local file in the project root');
    console.log('   2. Add: NEXT_PUBLIC_SUPABASE_URL=your-url');
    console.log('   3. Add: NEXT_PUBLIC_SUPABASE_ANON_KEY=your-key');
    console.log('\n   Or set them in your Vercel project settings for deployment.');
    process.exit(1);
  }

  console.log('\n🔌 Step 2: Initializing Supabase Client');
  console.log('-'.repeat(50));

  let supabase;
  try {
    supabase = getSupabase();
    if (!supabase) {
      throw new Error('Failed to get Supabase client');
    }
    console.log('✅ Supabase client initialized successfully');
  } catch (error: any) {
    console.error('❌ Failed to initialize Supabase client:', error.message);
    process.exit(1);
  }

  console.log('\n🌐 Step 3: Testing Database Connection');
  console.log('-'.repeat(50));

  try {
    const { data, error, count } = await supabase
      .from('entities')
      .select('*', { count: 'exact' })
      .limit(1);

    if (error) {
      console.error('❌ Database query failed:', error.message);
      console.error('   Code:', error.code);
      console.error('   Details:', error.details);
      console.error('   Hint:', error.hint);
      
      if (error.code === '42P01') {
        console.log('\n💡 The "entities" table does not exist.');
        console.log('   Run the SQL from supabase-schema.sql in your Supabase SQL Editor.');
      } else if (error.code === '42501') {
        console.log('\n💡 Permission denied. Check your Row Level Security (RLS) policies.');
      }
      process.exit(1);
    }

    console.log('✅ Database connection successful!');
    console.log(`   Found ${count || 0} entities in the database`);
    
    if (data && data.length > 0) {
      console.log('\n📊 Sample entity:');
      console.log('   ID:', data[0].id);
      console.log('   Name:', data[0].name);
      console.log('   Country:', data[0].country);
    } else {
      console.log('\n⚠️  Table exists but is empty.');
      console.log('   You may want to seed the database with data.');
    }

  } catch (error: any) {
    console.error('❌ Unexpected error during query:', error.message);
    console.error('   Stack:', error.stack);
    process.exit(1);
  }

  console.log('\n📋 Step 4: Checking Table Structure');
  console.log('-'.repeat(50));

  try {
    const { data, error } = await supabase
      .from('entities')
      .select('id, name, country, category, type')
      .limit(1);

    if (error) {
      console.error('❌ Error checking table structure:', error.message);
    } else {
      console.log('✅ Table structure looks good');
      if (data && data.length > 0) {
        console.log('   Available columns:', Object.keys(data[0]).join(', '));
      }
    }
  } catch (error: any) {
    console.error('❌ Error:', error.message);
  }

  console.log('\n' + '='.repeat(50));
  console.log('✅ SUPABASE CONNECTION TEST PASSED!');
  console.log('='.repeat(50));
  console.log('\n🎉 Your Supabase connection is working correctly.');
  console.log('   You can now use the Supabase client in your application.\n');
}

testConnection().catch((error) => {
  console.error('\n❌ Test failed with error:', error);
  process.exit(1);
});

