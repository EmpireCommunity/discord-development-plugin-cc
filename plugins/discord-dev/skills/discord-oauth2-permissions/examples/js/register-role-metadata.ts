// Register (replace) the app's Linked Roles metadata schema. Run once per schema change:
//   node register-role-metadata.js   (after compiling, or with a TS runner)
// Uses the BOT token; at most 5 records; keys are a-z, 0-9 and _ (1-50 chars).
// Writing a user's values happens later with THEIR Bearer token: see oauth2-server.ts.
//
// .env.example
//   DISCORD_TOKEN=
//   DISCORD_APPLICATION_ID=

import {
	ApplicationRoleConnectionMetadataType,
	REST,
	Routes,
	type RESTPutAPIApplicationRoleConnectionMetadataJSONBody,
} from 'discord.js';

const token = process.env.DISCORD_TOKEN;
const applicationId = process.env.DISCORD_APPLICATION_ID;
if (!token || !applicationId) throw new Error('Set DISCORD_TOKEN and DISCORD_APPLICATION_ID');

const records: RESTPutAPIApplicationRoleConnectionMetadataJSONBody = [
	{
		key: 'level',
		name: 'Level',
		description: 'Minimum player level',
		type: ApplicationRoleConnectionMetadataType.IntegerGreaterThanOrEqual,
	},
	{
		key: 'verified',
		name: 'Verified player',
		description: 'Has a verified game account',
		type: ApplicationRoleConnectionMetadataType.BooleanEqual,
	},
	{
		key: 'joined_at',
		name: 'Playing since',
		description: 'Days since the account was created',
		type: ApplicationRoleConnectionMetadataType.DatetimeLessThanOrEqual,
	},
];

const rest = new REST({ version: '10' }).setToken(token);
// PUT replaces the whole list. With a logged-in client you can use
// client.application.editRoleConnectionMetadataRecords([...]) instead.
const saved = await rest.put(Routes.applicationRoleConnectionMetadata(applicationId), { body: records });
console.log('Registered metadata:', JSON.stringify(saved, null, 2));
