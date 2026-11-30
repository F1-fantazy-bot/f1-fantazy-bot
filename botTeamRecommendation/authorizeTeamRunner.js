const guid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const signingKeys = new Map();

async function authorizeTeamRunner(authorization, env = process.env) {
  const { F1_TEAM_RECOMMENDATION_TENANT_ID: tenantId, F1_TEAM_RECOMMENDATION_API_CLIENT_ID: audience,
    F1_TEAM_RECOMMENDATION_RUNNER_PRINCIPAL_ID: principalId } = env;
  if (![tenantId, audience, principalId].every((id) => guid.test(id || ''))) {
    return { status: 503, body: { error: 'team_recommendation_disabled' } };
  }

  const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(authorization || '')?.[1];
  if (token) {
    const tenant = tenantId.toLowerCase();
    const authority = `https://login.microsoftonline.com/${tenant}`;
    const { createRemoteJWKSet, jwtVerify } = await import('jose');
    if (!signingKeys.has(tenant)) {
      signingKeys.set(tenant, createRemoteJWKSet(new URL(`${authority}/discovery/v2.0/keys`)));
    }

    try {
      const { payload } = await jwtVerify(token, signingKeys.get(tenant), {
        algorithms: ['RS256'], issuer: `${authority}/v2.0`, audience: audience.toLowerCase(),
        requiredClaims: ['exp', 'nbf'],
      });
      if (payload.ver === '2.0' && payload.tid === tenant && payload.idtyp === 'app' &&
          payload.oid === principalId.toLowerCase()) {
        return null;
      }

      return { status: 403, body: { error: 'team_runner_not_allowed' } };
    } catch {
      // Deny access when the token or its signing key cannot be verified.
    }
  }

  return { status: 401, headers: { 'WWW-Authenticate': 'Bearer' }, body: { error: 'invalid_team_runner_token' } };
}

module.exports = { authorizeTeamRunner };
