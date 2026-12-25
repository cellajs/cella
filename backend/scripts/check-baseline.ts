// review:unreviewed

import { migrationFolders, migrationSql, squashedFolder } from './db/baseline';
import { requireLiveHistory } from './db/live-release';

const [baseline] = migrationFolders();
const squashed = squashedFolder(migrationSql(baseline));
if (squashed) await requireLiveHistory(squashed, baseline);
console.info(`✓ Production's database can start from ${baseline}`);
