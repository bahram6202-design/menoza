module.exports = {
  apps: [{
    name: 'menoza',
    script: 'src/server.js',
    instances: process.env.WEB_CONCURRENCY || 'max',
    exec_mode: 'cluster',
    max_memory_restart: '350M',
    env: { NODE_ENV: 'production' },
    error_file: 'logs/error.log',
    out_file: 'logs/out.log',
    merge_logs: true,
    watch: false
  }]
};
