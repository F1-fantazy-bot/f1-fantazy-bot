const { recommendBotTeam, TeamRecommendationError } = require('../src/services/botTeamRecommendationService');

module.exports = async function (context, req) {
  const account = process.env.F1_TEAM_ACCOUNT_FINGERPRINT;
  const teamNo = Number(process.env.F1_MANAGED_TEAM_NUMBER);
  if (!/^[a-f0-9]{64}$/.test(account || '') || ![1, 2, 3].includes(teamNo)) {
    context.res = { status: 503, body: { error: 'team_recommendation_disabled' } };

    return;
  }
  if (req.body?.account !== account || req.body.teamNo !== teamNo) {
    context.res = { status: 403, body: { error: 'team_not_allowed' } };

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
