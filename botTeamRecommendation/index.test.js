jest.mock('../src/services/botTeamRecommendationService', () => ({
  recommendBotTeam: jest.fn(),
  TeamRecommendationError: class extends Error {},
}));

const handler = require('./index');
const { recommendBotTeam } = require('../src/services/botTeamRecommendationService');
const { bindings } = require('./function.json');

const account = 'a'.repeat(64);
const originalEnv = process.env;

beforeEach(() => {
  process.env = { ...originalEnv, F1_TEAM_ACCOUNT_FINGERPRINT: account };
  recommendBotTeam.mockReset();
});

afterEach(() => {
  process.env = originalEnv;
});

test('uses Azure function-key authentication for POST', () => {
  expect(bindings[0]).toMatchObject({ authLevel: 'function', methods: ['post'] });
});

test('rejects other accounts before loading inputs', async () => {
  const context = {};
  await handler(context, { body: { account: 'b'.repeat(64), teamNo: 1 } });
  expect(context.res.status).toBe(403);
  expect(recommendBotTeam).not.toHaveBeenCalled();
});

test.each([undefined, null, 0, 4, 1.5, '2'])('rejects an invalid team number %s', async (teamNo) => {
  const context = {};
  await handler(context, { body: { account, teamNo } });
  expect(context.res).toEqual({ status: 400, body: { error: 'invalid_team_number' } });
  expect(recommendBotTeam).not.toHaveBeenCalled();
});

test.each([1, 2, 3])('passes requested team %s through for the configured account', async (teamNo) => {
  const context = {};
  const body = { account, teamNo };
  recommendBotTeam.mockResolvedValue({ round: 23 });

  await handler(context, { body });
  expect(recommendBotTeam).toHaveBeenCalledWith(body);
  expect(context.res).toEqual({ status: 200, body: { round: 23 } });
});
