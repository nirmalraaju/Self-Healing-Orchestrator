const fs = require('fs');
const path = require('path');
const http = require('http');

// Simple configuration: specify local folder to scan, and target repository label
const CONFIG = {
  targetFolder: path.join(__dirname, '../dashboard/src'), // Scans the dashboard src folder by default
  repositoryName: 'google/compliance-orchestrator-ui',
  branchName: 'main',
  webhookUrl: 'http://localhost:3000/api/webhook/pr',
  allowedExtensions: ['.js', '.jsx', '.html', '.css', '.ts', '.tsx']
};

// Recursively traverse folder and read file contents
function readDirectoryFiles(dir, fileList = {}) {
  const files = fs.readdirSync(dir);

  files.forEach(file => {
    const filePath = path.join(dir, file);
    const stat = fs.statSync(filePath);

    if (stat.isDirectory()) {
      // Ignore node_modules, .git, and dist
      if (file !== 'node_modules' && file !== '.git' && file !== 'dist') {
        readDirectoryFiles(filePath, fileList);
      }
    } else {
      const ext = path.extname(file);
      if (CONFIG.allowedExtensions.includes(ext)) {
        const relativePath = path.relative(path.join(__dirname, '..'), filePath).replace(/\\/g, '/');
        const content = fs.readFileSync(filePath, 'utf-8');
        // Cap file size to prevent giant payloads
        if (content.length < 50000) {
          fileList[relativePath] = content;
        }
      }
    }
  });

  return fileList;
}

function run() {
  console.log(`📂 Reading files recursively from: ${CONFIG.targetFolder}`);
  let filesMap;
  try {
    filesMap = readDirectoryFiles(CONFIG.targetFolder);
  } catch (err) {
    console.error('Failed to read directory:', err.message);
    return;
  }

  const fileCount = Object.keys(filesMap).length;
  console.log(`Found ${fileCount} files matching allowed code extensions.`);
  if (fileCount === 0) {
    console.warn('No source files found to scan. Exiting.');
    return;
  }

  // Construct webhook payload
  const payload = JSON.stringify({
    repository: CONFIG.repositoryName,
    commit: 'local-' + Math.random().toString(36).substring(2, 10),
    branch: CONFIG.branchName,
    files: filesMap
  });

  console.log('Sending webhook PR payload to orchestrator...');
  
  const url = new URL(CONFIG.webhookUrl);
  const req = http.request({
    hostname: url.hostname,
    port: url.port,
    path: url.pathname,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload)
    }
  }, (res) => {
    let body = '';
    res.on('data', chunk => body += chunk);
    res.on('end', () => {
      console.log(`Status Code: ${res.statusCode}`);
      console.log('Response:', body);
      console.log('\n✅ Scan initiated! Open your dashboard (http://localhost:5174/) to watch the progress.');
    });
  });

  req.on('error', (err) => {
    console.error('❌ Webhook request failed. Make sure server.js is running on port 3000. Error:', err.message);
  });

  req.write(payload);
  req.end();
}

run();
