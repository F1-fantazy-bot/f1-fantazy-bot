const { recommendBotTeam, TeamRecommendationError } = require('../src/services/botTeamRecommendationService');
const { authorizeTeamRunner } = require('./authorizeTeamRunner');

module.exports = async function (context, req) {
  const authError = await authorizeTeamRunner(req.headers?.authorization);
  if (authError) {
    context.res = authError;

    return;
  }

  const account = process.env.F1_TEAM_ACCOUNT_FINGERPRINT;
  if (!/^[a-f0-9]{64}$/.test(account || '')) {
    context.res = { status: 503, body: { error: 'team_recommendation_disabled' } };

    return;
  }
  if (req.body?.account !== account) {
    context.res = { status: 403, body: { error: 'team_not_allowed' } };

    return;
  }

  if (![1, 2, 3].includes(req.body.teamNo)) {
    context.res = { status: 400, body: { error: 'invalid_team_number' } };

    return;
  }

  try {
    context.res = { status: 200, body: await recommendBotTeam(req.body) };
  } catch (error) {
    const known = error instanceof TeamRecommendationError;
    context.res = { status: known ? error.status : 503,
      body: { error: known ? error.code : 'recommendation_unavailable' } };
  }
};
