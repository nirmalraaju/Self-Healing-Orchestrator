const { createClient } = require('@supabase/supabase-js');
const dotenv = require('dotenv');

dotenv.config();

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);

async function testFullFlow() {
  console.log('Inserting mock scan...');
  const { data: scan, error: scanErr } = await supabase
    .from('scans')
    .insert([{ repository_name: 'test/repo', commit_hash: 'abcdef1', status: 'INGESTING' }])
    .select()
    .single();

  if (scanErr) {
    console.error('Scan Insert Error:', scanErr);
    return;
  }
  console.log('Inserted Scan:', scan);

  console.log('Inserting mock violation...');
  const { data: violation, error: violErr } = await supabase
    .from('violations')
    .insert([{
      scan_id: scan.id,
      file_path: 'src/components/Button.jsx',
      line_number: 42,
      severity: 'HIGH',
      description: 'Missing ARIA label on interactive element.'
    }])
    .select()
    .single();

  if (violErr) {
    console.error('Violation Insert Error:', violErr);
    return;
  }
  console.log('Inserted Violation:', violation);

  console.log('Inserting mock patch...');
  const { data: patch, error: patchErr } = await supabase
    .from('patches')
    .insert([{
      violation_id: violation.id,
      original_code: '<button onClick={submit}>Submit</button>',
      patched_code: '<button aria-label="Submit form" onClick={submit}>Submit</button>'
    }])
    .select()
    .single();

  if (patchErr) {
    console.error('Patch Insert Error:', patchErr);
    return;
  }
  console.log('Inserted Patch:', patch);

  // Clean up
  console.log('Cleaning up mock data...');
  await supabase.from('patches').delete().eq('id', patch.id);
  await supabase.from('violations').delete().eq('id', violation.id);
  await supabase.from('scans').delete().eq('id', scan.id);
  console.log('Cleanup complete!');
}

testFullFlow();
