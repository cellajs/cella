import { defineBackendModule } from '#/lib/module';

defineBackendModule({
  name: 'actors',
  owner: 'cella',
  packages: ['backend'],
  description: 'Who writes rows: users and service accounts.',
});
