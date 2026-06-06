import express from 'express';
import { Queue } from 'bullmq';
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import Redis from 'ioredis';
import { Octokit } from '@octokit/rest';

dotenv.config();

const app = express();
app.use(express.json());

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Initialize GitHub client only if GITHUB_TOKEN is present
const githubToken = process.env.GITHUB_TOKEN;
let octokit = null;

if (githubToken) {
  console.log('✅ GITHUB_TOKEN detected. Activating live GitHub API PR scanning.');
  octokit = new Octokit({ auth: githubToken });
} else {
  console.warn('⚠️ GITHUB_TOKEN not configured. GitHub API PR scanning is disabled. Webhooks will fall back to local/default code blocks.');
}

// Test Redis connection first to prevent unhandled background connection crashes in BullMQ
let scanQueue = null;
let isRedisConnected = false;

const redisConnection = new Redis({
  host: process.env.REDIS_HOST || 'localhost',
  port: process.env.REDIS_PORT || 6379,
  maxRetriesPerRequest: 1, // Fail fast if not running
});

redisConnection.on('error', (err) => {
  console.warn('⚠️ Redis not detected. Enabling resilient In-Memory Queue Simulation fallback.');
  isRedisConnected = false;
  redisConnection.disconnect();
});

redisConnection.on('connect', () => {
  console.log('✅ Redis connection established. Enabling BullMQ.');
  isRedisConnected = true;
  scanQueue = new Queue('CodeScanQueue', {
    connection: redisConnection
  });
});

// Default Mock Codebase Files if none are passed in manual webhook payload
const DEFAULT_FILES = {
  'src/components/PrimaryButton.jsx': 'export const PrimaryButton = ({ onClick, icon }) => {\n  return (\n    <button className="btn-p" onClick={onClick}>\n      <Icon name={icon} />\n    </button>\n  );\n};',
  'server/auth.js': 'const JWT_SECRET = "dev_secret_compliance_guard_2026";\nconst token = jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: "1h" });',
  'src/pages/Register.jsx': '<form onSubmit={register}>\n  <input type="email" placeholder="Email" />\n  <button type="submit">Sign Up</button>\n</form>'
};

// Dynamic Auditor & Medic Logic
// Agent 1 (Auditor): Scans codebase, parses syntax, and outputs exact line-number violations.
// Agent 2 (Medic): Generates contextual fixes/patches for identified violations.
function runAuditorAndMedic(files) {
  const violationsList = [];

  for (const [filepath, content] of Object.entries(files)) {
    const lines = content.split('\n');
    
    lines.forEach((line, index) => {
      const lineNum = index + 1;

      // 1. Accessibility Checks (Search for buttons lacking aria-label)
      if (line.includes('<button') && !line.includes('aria-label')) {
        let btnLabel = 'action';
        const buttonTextMatch = line.match(/>([^<]+)<\/button>/);
        if (buttonTextMatch) {
          btnLabel = buttonTextMatch[1].toLowerCase().trim();
        }
        
        const patchedLine = line.replace('<button', `<button aria-label="${btnLabel} button"`);
        
        violationsList.push({
          file_path: filepath,
          line_number: lineNum,
          severity: 'HIGH',
          description: 'Missing ARIA label on interactive button element.',
          original_code: line,
          patched_code: patchedLine
        });
      }

      // 2. Security Checks (Search for hardcoded API keys/passwords/secrets)
      const secretRegex = /(SECRET|KEY|PASSWORD|TOKEN)\s*=\s*["']([^"']+)["']/i;
      const secretMatch = line.match(secretRegex);
      if (secretMatch) {
        const varName = secretMatch[1].toUpperCase();
        
        const patchedLine = `// Resolved Security Violation: Loaded from environment variables\nconst ${secretMatch[1]} = process.env.${varName}_KEY;\nif (!${secretMatch[1]}) {\n  throw new Error("${varName}_KEY variable is missing in process.env configuration.");\n}`;

        violationsList.push({
          file_path: filepath,
          line_number: lineNum,
          severity: 'CRITICAL',
          description: `Hardcoded sensitive credentials (${varName.toLowerCase()}) detected in source code.`,
          original_code: line,
          patched_code: patchedLine
        });
      }

      // 3. GDPR Compliance Checks (Search for input forms without a consent checkbox)
      if (line.includes('<form') && !content.includes('type="checkbox"') && !content.includes('consent')) {
        const patchedLine = `${line}\n  <div className="gdpr-consent-wrap" style={{ margin: "10px 0", display: "flex", gap: "6px", fontSize: "0.8rem" }}>\n    <input type="checkbox" id="gdpr-consent-check" required />\n    <label htmlFor="gdpr-consent-check">I agree to the privacy policy and consent to tracking.</label>\n  </div>`;

        violationsList.push({
          file_path: filepath,
          line_number: lineNum,
          severity: 'MEDIUM',
          description: 'Missing user consent checkbox and privacy policy agreement for GDPR compliance.',
          original_code: line,
          patched_code: patchedLine
        });
      }
    });
  }

  return violationsList;
}

// Fetch Raw Files from GitHub REST API
async function fetchPRFilesFromGitHub(owner, repo, pullNumber, commitSha) {
  const filesMap = {};
  if (!octokit) return filesMap;

  console.log(`[GitHub API] Fetching file list for PR #${pullNumber} in ${owner}/${repo}`);
  try {
    const { data: prFiles } = await octokit.pulls.listFiles({
      owner,
      repo,
      pull_number: pullNumber
    });

    for (const file of prFiles) {
      if (file.status === 'removed' || file.binary) continue;
      
      console.log(`[GitHub API] Fetching file content: ${file.filename} at commit ${commitSha}`);
      const { data: contentResponse } = await octokit.repos.getContent({
        owner,
        repo,
        path: file.filename,
        ref: commitSha
      });

      if (contentResponse.content) {
        const decoded = Buffer.from(contentResponse.content, 'base64').toString('utf-8');
        filesMap[file.filename] = decoded;
      }
    }
  } catch (err) {
    console.error('❌ GitHub API Content Ingestion Failed:', err.message);
  }

  return filesMap;
}

// Resilient asynchronous scanning pipeline
async function executeScanPipeline(scanId, files) {
  console.log(`[Pipeline] Starting scan analysis for scan: ${scanId}`);
  
  try {
    // 1. Ingesting -> Auditing
    await supabase.from('scans').update({ status: 'AUDITING' }).eq('id', scanId);
    await delay(2500);

    const violationsFound = runAuditorAndMedic(files);
    console.log(`[Auditor Agent] Found ${violationsFound.length} violations for scan: ${scanId}`);

    // 2. Auditing -> Patching
    await supabase.from('scans').update({ status: 'PATCHING' }).eq('id', scanId);
    await delay(3000);

    // Save findings to Supabase
    for (const v of violationsFound) {
      // Insert violation
      const { data: violData, error: violError } = await supabase
        .from('violations')
        .insert([{
          scan_id: scanId,
          file_path: v.file_path,
          line_number: v.line_number,
          severity: v.severity,
          description: v.description
        }])
        .select()
        .single();

      if (violError) {
        console.error('Error inserting violation:', violError);
        continue;
      }

      // Insert corresponding patch (status is PENDING by default)
      if (violData) {
        const { error: patchError } = await supabase
          .from('patches')
          .insert([{
            violation_id: violData.id,
            original_code: v.original_code,
            patched_code: v.patched_code,
            status: 'PENDING'
          }]);

        if (patchError) {
          console.error('Error inserting patch:', patchError);
        }
      }
    }

    // 3. Patching -> Completed
    await supabase.from('scans').update({ status: 'COMPLETED' }).eq('id', scanId);
    console.log(`[Pipeline] Scan ${scanId} completed successfully!`);

  } catch (err) {
    console.error(`[Pipeline] Error in scan execution for ID ${scanId}:`, err);
  }
}

// The Webhook Endpoint
app.post('/api/webhook/pr', async (req, res) => {
  const { repository, commit, branch, files, pull_request } = req.body;

  let owner = '';
  let repoName = '';
  let commitSha = commit || '';
  let branchName = branch || 'main';
  let pullNumber = null;
  let isGitHubWebhook = false;

  // Case A: Standard GitHub Pull Request Webhook Event
  if (pull_request && req.body.repository) {
    isGitHubWebhook = true;
    owner = req.body.repository.owner.login;
    repoName = req.body.repository.name;
    commitSha = pull_request.head.sha;
    branchName = pull_request.head.ref;
    pullNumber = pull_request.number;
    console.log(`[Webhook] Received GitHub PR Webhook. repo=${owner}/${repoName}, pr=${pullNumber}, branch=${branchName}`);
  } else {
    // Case B: Local Testing Script / Manual REST Trigger
    const parts = (repository || '').split('/');
    owner = parts[0] || 'manual';
    repoName = parts[1] || 'repo';
    console.log(`[Webhook] Received Manual Trigger. repo=${owner}/${repoName}, branch=${branchName}`);
  }

  if (!owner || !repoName || !commitSha) {
    return res.status(400).json({ error: 'Missing repository identifier, owner details, or commit hash.' });
  }

  // 1. Insert a new scan record into Supabase
  const { data: scanData, error } = await supabase
    .from('scans')
    .insert([{ 
      repository_name: `${owner}/${repoName}`, 
      commit_hash: commitSha, 
      branch_name: branchName,
      status: 'INGESTING' 
    }])
    .select()
    .single();

  if (error) {
    console.error('Database Scan Creation Error:', error);
    return res.status(500).json({ error: error.message });
  }

  // 2. Queue Scan processing (Redis vs In-Memory Fallback)
  // Define queue job executor
  const scanTask = async () => {
    let resolvedFiles = DEFAULT_FILES;

    if (isGitHubWebhook && octokit) {
      // Fetch files dynamically from GitHub API
      resolvedFiles = await fetchPRFilesFromGitHub(owner, repoName, pullNumber, commitSha);
    } else if (files && Object.keys(files).length > 0) {
      // Use provided files payload directly (manual trigger / local test script)
      resolvedFiles = files;
    }

    await executeScanPipeline(scanData.id, resolvedFiles);
  };

  if (isRedisConnected && scanQueue) {
    await scanQueue.add('AnalyzeCode', { scanId: scanData.id, isGitHub: isGitHubWebhook, owner, repoName, pullNumber, commitSha, files });
    console.log(`[BullMQ] Scan queued for repository ${owner}/${repoName} with ID: ${scanData.id}`);
  } else {
    // Fire background task (resilient fallback)
    scanTask();
    console.log(`[Fallback] Scan triggered in-memory for repository ${owner}/${repoName} with ID: ${scanData.id}`);
  }

  // 3. Immediately return 200 OK so webhooks do not time out
  res.status(200).json({ 
    message: isGitHubWebhook ? 'GitHub PR Webhook accepted. Processing.' : 'Webhook received. Scan initiated.', 
    scanId: scanData.id 
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Webhook server running on port ${PORT}`));