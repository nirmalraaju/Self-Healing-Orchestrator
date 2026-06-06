import { Worker } from 'bullmq';
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config();
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const worker = new Worker('CodeScanQueue', async (job) => {
  const { scanId } = job.data;
  console.log(`Processing scan: ${scanId}`);

  // Simulate Agent 1 (Auditor) spinning up
  await supabase.from('scans').update({ status: 'AUDITING' }).eq('id', scanId);
  await delay(3000); // Fake processing time

  // Mock Agent 1 Output
  const { data: violation } = await supabase
    .from('violations')
    .insert([{
      scan_id: scanId,
      file_path: 'src/components/Button.jsx',
      line_number: 42,
      severity: 'HIGH',
      description: 'Missing ARIA label on interactive element.'
    }])
    .select()
    .single();

  // Simulate Agent 2 (Medic) spinning up
  await supabase.from('scans').update({ status: 'PATCHING' }).eq('id', scanId);
  await delay(3000); // Fake patching time

  // Mock Agent 2 Output
  await supabase.from('patches').insert([{
    violation_id: violation.id,
    original_code: '<button onClick={submit}>Submit</button>',
    patched_code: '<button aria-label="Submit form" onClick={submit}>Submit</button>',
  }]);

  // Finish Job
  await supabase.from('scans').update({ status: 'COMPLETED' }).eq('id', scanId);
  console.log(`Scan ${scanId} completed!`);

}, { connection: { host: 'localhost', port: 6379 } });