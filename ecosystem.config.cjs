module.exports = {
  apps: [
    {
      name: 'deltahash-bot',
      script: 'index.js',
      cwd: __dirname,
      autorestart: true,
      max_restarts: 10,
      watch: false,
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      error_file: 'logs/pm2-error.log',
      out_file: 'logs/pm2-out.log',
      merge_logs: true
    }
  ]
};
