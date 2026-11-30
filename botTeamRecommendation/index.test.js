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
  process.env = { ...originalEnv, F1_TEAM_ACCOUNT_FINGERPRINT: account, F1_MANAGED_TEAM_NUMBER: '1' };
  recommendBotTeam.mockReset();
});

afterEach(() => {
  process.env = originalEnv;
});

test('uses Azure function-key authentication for POST', () => {
  expect(bindings[0]).toMatchObject({ authLevel: 'function', methods: ['post'] });
});

test('rejects other accounts or team numbers before loading inputs', async () => {
  for (const body of [{ account: 'b'.repeat(64), teamNo: 1 }, { account, teamNo: 2 }]) {
    const context = {};
    await handler(context, { body });
    expect(context.res.status).toBe(403);
  }
  expect(recommendBotTeam).not.toHaveBeenCalled();
});

test('the allowed account receives the calculator result', async () => {
  const context = {};
  const body = { account, teamNo: 1 };
  recommendBotTeam.mockResolvedValue({ round: 23 });

  await handler(context, { body });
  expect(recommendBotTeam).toHaveBeenCalledWith(body);
  expect(context.res).toEqual({ status: 200, body: { round: 23 } });
});
