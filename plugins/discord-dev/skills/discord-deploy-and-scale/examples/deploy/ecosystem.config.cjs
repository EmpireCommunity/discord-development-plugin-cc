// pm2 process file for a Discord Gateway bot. Start with: pm2 start ecosystem.config.cjs
// Keep secrets out of this file (R1): export them in the shell that runs pm2, or load .env
// through Node's --env-file (Node 20.6+), as below.
// Option reference (check before adding more): https://pm2.keymetrics.io/docs/usage/application-declaration/

module.exports = {
	apps: [
		{
			name: 'discord-bot',
			cwd: __dirname,

			// discord.js (built output):
			script: 'dist/index.js',
			// Node exits at startup if .env is missing; export the variables instead if there is no file.
			node_args: ['--env-file=.env'],
			// discord.py instead (absolute path to the project venv's interpreter). Remove node_args:
			// pm2 passes it to any interpreter, and Python rejects --env-file.
			// script: 'bot.py',
			// interpreter: '/opt/discord-bot/.venv/bin/python',

			// One process: duplicate Gateway sessions would answer every event twice.
			instances: 1,
			exec_mode: 'fork',

			// Restart crashes with a growing delay, but not exit 78 (fatal Gateway config error).
			autorestart: true,
			stop_exit_codes: [78],
			exp_backoff_restart_delay: 1000,
			// Give up after 10 restarts that each lived less than 30 s.
			max_restarts: 10,
			min_uptime: '30s',

			// Grace period between the stop signal and SIGKILL, so the bot can close the Gateway.
			kill_timeout: 10000,

			env: {
				NODE_ENV: 'production',
			},
		},
	],
};
