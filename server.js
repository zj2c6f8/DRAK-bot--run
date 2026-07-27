const express = require('express');
const { spawn, exec } = require('child_process');
const path = require('path');
fromFs = require('fs');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// In-memory store for running processes & logs
const apps = {};

// Ensure apps directory exists
const APPS_DIR = path.join(__dirname, 'hosted_apps');
if (!fs.existsSync(APPS_DIR)) {
    fs.mkdirSync(APPS_DIR, { recursive: true });
}

// Get status of all apps
app.get('/api/apps', (req, res) => {
    const list = Object.keys(apps).map(id => ({
        id,
        name: apps[id].name,
        repoUrl: apps[id].repoUrl,
        status: apps[id].status,
        startTime: apps[id].startTime
    }));
    res.json({ success: true, apps: list });
});

# Create/Deploy a new App from GitHub Repo
app.post('/api/deploy', (req, res) => {
    const { appName, repoUrl, envVars } = req.body;
    if (!appName || !repoUrl) {
        return res.status(400).json({ success: false, message: 'App Name & GitHub Repo URL required!' });
    }

    const appId = appName.toLowerCase().replace(/[^a-z0-9]/g, '-');
    const appPath = path.join(APPS_DIR, appId);

    if (apps[appId] && apps[appId].process) {
        try {
            apps[appId].process.kill();
        } catch (e) {}
    }

    apps[appId] = {
        id: appId,
        name: appName,
        repoUrl,
        envVars: envVars || {},
        status: 'DEPLOYING',
        logs: [`[DRAK TECH ZONE] Starting deployment for ${appName}...\n`],
        startTime: new Date().toISOString()
    };

    res.json({ success: true, message: 'Deployment started!', appId });

    // Background Deploy Process
    const addLog = (data) => {
        const str = data.toString();
        apps[appId].logs.push(str);
        if (apps[appId].logs.length > 500) apps[appId].logs.shift();
    };

    addLog(`[1/4] Cloning repository: ${repoUrl}...\n`);
    
    // Clean directory if exists
    if (fs.existsSync(appPath)) {
        fs.rmSync(appPath, { recursive: true, force: true });
    }

    exec(`git clone ${repoUrl} "${appPath}"`, (err, stdout, stderr) => {
        if (err) {
            addLog(`[ERROR] Git clone failed: ${err.message}\n`);
            apps[appId].status = 'FAILED';
            return;
        }

        addLog(`[2/4] Git clone completed! Installing npm dependencies...\n`);

        // Write .env file
        if (envVars) {
            let envContent = '';
            for (const [key, val] of Object.entries(envVars)) {
                if (key.trim()) envContent += `${key.trim()}=${val.trim()}\n`;
            }
            fs.writeFileSync(path.join(appPath, '.env'), envContent);
        }

        exec('npm install', { cwd: appPath }, (err, stdout, stderr) => {
            if (err) {
                addLog(`[WARNING] npm install warning/error: ${err.message}\n`);
            }
            addLog(`[3/4] Dependencies installed! Starting Bot...\n`);

            // Check package.json for start script or index.js
            let startCmd = 'node';
            let startArgs = ['index.js'];
            const pkgPath = path.join(appPath, 'package.json');
            if (fs.existsSync(pkgPath)) {
                try {
                    const pkg = JSON.parse(fs.readFileSync(pkgPath));
                    if (pkg.main) startArgs = [pkg.main];
                } catch(e) {}
            }

            const childEnv = { ...process.env, ...envVars };
            const child = spawn(startCmd, startArgs, { cwd: appPath, env: childEnv });

            apps[appId].process = child;
            apps[appId].status = 'RUNNING';
            addLog(`[4/4] 🚀 ${appName} is now ONLINE & RUNNING 24/7!\n`);

            child.stdout.on('data', (data) => addLog(data));
            child.stderr.on('data', (data) => addLog(`[STDERR] ${data}`));

            child.on('close', (code) => {
                addLog(`\n[DRAK TECH ZONE] Process exited with code: ${code}\n`);
                apps[appId].status = 'STOPPED';
            });
        });
    });
});

// Get logs for an app
app.get('/api/logs/:appId', (req, res) => {
    const { appId } = req.params;
    if (!apps[appId]) return res.json({ success: false, logs: [] });
    res.json({ success: true, status: apps[appId].status, logs: apps[appId].logs });
});

// Stop an app
app.post('/api/stop/:appId', (req, res) => {
    const { appId } = req.params;
    if (apps[appId] && apps[appId].process) {
        apps[appId].process.kill();
        apps[appId].status = 'STOPPED';
        apps[appId].logs.push('\n[DRAK TECH ZONE] Process manually stopped.\n');
        return res.json({ success: true, message: 'App stopped.' });
    }
    res.json({ success: false, message: 'App not running.' });
});

// Restart an app
app.post('/api/restart/:appId', (req, res) => {
    const { appId } = req.params;
    if (apps[appId]) {
        const appPath = path.join(APPS_DIR, appId);
        if (apps[appId].process) {
            try { apps[appId].process.kill(); } catch (e) {}
        }
        
        let startCmd = 'node';
        let startArgs = ['index.js'];
        const pkgPath = path.join(appPath, 'package.json');
        if (fs.existsSync(pkgPath)) {
            try {
                const pkg = JSON.parse(fs.readFileSync(pkgPath));
                if (pkg.main) startArgs = [pkg.main];
            } catch(e) {}
        }

        const childEnv = { ...process.env, ...apps[appId].envVars };
        const child = spawn(startCmd, startArgs, { cwd: appPath, env: childEnv });

        apps[appId].process = child;
        apps[appId].status = 'RUNNING';
        apps[appId].logs.push('\n[DRAK TECH ZONE] Bot restarted!\n');

        child.stdout.on('data', (data) => apps[appId].logs.push(data.toString()));
        child.stderr.on('data', (data) => apps[appId].logs.push(`[STDERR] ${data}`));

        child.on('close', (code) => {
            apps[appId].status = 'STOPPED';
        });

        return res.json({ success: true, message: 'Bot restarted successfully!' });
    }
    res.json({ success: false, message: 'App not found.' });
});

app.listen(PORT, () => {
    console.log(`====================================================`);
    console.log(`  𝐃𝐑𝐀𝐊 𝐓𝐄𝐂𝐇 𝐙𝐎𝐍𝐄 𝐁𝐎𝐓 𝐑𝐔𝐍 𝐖𝐄𝐁 𝐀𝐏𝐏 💫`);
    console.log(`  Server is live on http://localhost:${PORT}`);
    console.log(`====================================================`);
});
