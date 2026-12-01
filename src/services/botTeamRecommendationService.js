const { calculateBestTeams } = require('../bestTeamsCalculator');
const { applyPrices } = require('../priceData');
const { prepareBestTeamsData } = require('../utils/bestTeamsData');
const { NAME_TO_CODE_CONSTRUCTORS_MAPPING } = require('../constants');
const { fetchCurrentSeasonRaces } = require('../raceScheduleService');
const { getFantasyData, getPricesData } = require('../azureStorageService');

class TeamRecommendationError extends Error {
  constructor(code, status = 409) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function requireData(condition, code, status) {
  if (!condition) {throw new TeamRecommendationError(code, status);}
}

function validRoster(roster) {
  const { drivers, constructors, boost } = roster || {};

  return Array.isArray(drivers) && drivers.length === 5 &&
    Array.isArray(constructors) && constructors.length === 2 &&
    [...drivers, ...constructors].every((id) => typeof id === 'string' && /^\d{1,15}$/.test(id)) &&
    new Set([...drivers, ...constructors]).size === 7 &&
    (boost === undefined || drivers.includes(boost));
}

function normalizedName(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\bgrand prix\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function sessionStart(session) {
  return /^\d{4}-\d{2}-\d{2}$/.test(session?.date) && /^\d{2}:\d{2}:\d{2}Z$/.test(session?.time)
    ? Date.parse(`${session.date}T${session.time}`) : NaN;
}

function assertSimulation(simulation, race, now, preview) {
  const stem = normalizedName(simulation?.SimulationName?.split('.')[0]);
  const names = [race.raceName, race.Circuit?.circuitName, race.Circuit?.Location?.locality]
    .map(normalizedName).filter(Boolean);
  const updated = Date.parse(simulation?.SimulationLastUpdate);
  const fp1 = sessionStart(race.FirstPractice);
  const oldest = preview ? fp1 - 14 * 24 * 60 * 60 * 1000 : fp1;
  requireData(stem && names.includes(stem) && Number.isFinite(fp1) &&
    updated >= oldest && updated <= now, 'simulation_not_current');
}

const constructorCode = (entry) => NAME_TO_CODE_CONSTRUCTORS_MAPPING[entry.name?.toLowerCase()?.trim()];
const isProjection = (data) => Number.isFinite(data?.expectedPoints) && Number.isFinite(data?.expectedPriceChange);

async function recommendBotTeam(input, {
  calendar = fetchCurrentSeasonRaces,
  simulation = getFantasyData,
  prices = getPricesData,
  calculate = calculateBestTeams,
  clock = Date.now,
} = {}) {
  const { season, round, current, previous, budget, transferAllowance, lockAt, preview = false } = input || {};
  requireData(Number.isInteger(season) && Number.isInteger(round) && round > 1 && typeof preview === 'boolean' &&
    Number.isFinite(budget) && budget > 0 && Number.isInteger(transferAllowance) &&
    transferAllowance >= 0 && transferAllowance <= 7 &&
    validRoster(current) && current.drivers.includes(current.boost) && validRoster(previous),
  'invalid_team_snapshot', 400);
  const [schedule, projection, priceData] = await Promise.all([calendar(), simulation(), prices()]);
  const table = schedule?.MRData?.RaceTable;
  const race = table?.Races?.find((entry) => Number(entry.round) === round);
  const now = clock();
  const sprintQualifying = race?.SprintQualifying ?? race?.SprintShootout;
  const sprint = Boolean(race?.Sprint || sprintQualifying);
  const qualifying = sessionStart(race?.Qualifying);
  const lock = sprint ? Math.min(qualifying, sessionStart(sprintQualifying)) : qualifying;
  requireData(race && Number(table.season) === season && Number(priceData?.matchdayId) === round &&
    lock > now && new Date(lock).toISOString() === lockAt, 'race_or_deadline_mismatch');
  assertSimulation(projection, race, now, preview);

  requireData(Array.isArray(projection.Drivers) && Array.isArray(projection.Constructors) &&
    Array.isArray(priceData.drivers) && Array.isArray(priceData.constructors), 'projection_unavailable');
  const driverEntries = new Map(priceData.drivers.map((entry) => [String(entry.id), entry]));
  const constructorEntries = new Map(priceData.constructors.map((entry) => [String(entry.id), entry]));
  const constructorsByCode = new Map();
  for (const [id, entry] of constructorEntries) {
    const code = constructorCode(entry);
    requireData(code && !constructorsByCode.has(code) &&
      Number.isFinite(Number(entry.price)) && Number(entry.price) > 0, 'constructor_identity_mismatch');
    constructorsByCode.set(code, id);
  }
  const drivers = Object.fromEntries(projection.Drivers.map((entry) => [entry.DR, entry]));
  const constructors = Object.fromEntries(projection.Constructors
    .filter((entry) => constructorsByCode.has(entry.CN)).map((entry) => [entry.CN, entry]));
  const priced = applyPrices({ drivers, constructors }, priceData);
  requireData(Object.keys(constructors).length === constructorsByCode.size &&
    Object.values(priced.constructors).every(isProjection) &&
    priceData.drivers.filter((entry) => entry.isActive).every((entry) => isProjection(drivers[entry.code])),
  'projection_unavailable');

  const currentDrivers = current.drivers.map((id) => driverEntries.get(id));
  const currentConstructors = current.constructors.map((id) => constructorEntries.get(id));
  requireData([...currentDrivers, ...currentConstructors].every((entry) => entry &&
    Number.isFinite(Number(entry.price)) && Number(entry.price) > 0), 'current_roster_unpriced');
  const cost = [...currentDrivers, ...currentConstructors].reduce((sum, entry) => sum + Number(entry.price), 0);
  requireData(Math.round((budget - cost) * 100) >= 0, 'budget_mismatch');

  const prepared = prepareBestTeamsData({
    drivers: priced.drivers,
    constructors: priced.constructors,
    driverEntries: priceData.drivers,
    nextRaceInfo: { weekendFormat: sprint ? 'sprint' : 'regular' },
    currentTeam: {
      drivers: currentDrivers.map((entry) => entry.code),
      driverIds: current.drivers,
      constructors: currentConstructors.map(constructorCode),
      boostDriverId: current.boost,
      costCapRemaining: Math.round((budget - cost) * 100) / 100,
      freeTransfers: transferAllowance,
    },
  });
  requireData(prepared.status === 'ok', 'projection_unavailable');
  // Retired constructors from the previous race still count as a transfer.
  const transferBaseline = { drivers: previous.drivers, constructors: previous.constructors.map(
    (id) => constructorCode(constructorEntries.get(id) || {}) || `retired:${id}`,
  ) };
  const [top] = calculate(prepared.calculationData, null, 0, 0, { resultCount: 1, transferBaseline });
  requireData(top && Number.isFinite(top.projected_points), 'no_recommendation');
  const lineup = { drivers: top.driver_ids, constructors: top.constructors.map((code) => constructorsByCode.get(code)),
    boost: top.boost_driver_id };
  requireData(validRoster(lineup) && lineup.boost, 'recommendation_identity_mismatch');

  return { season, round, lockAt, preview, lineup, budget, totalPrice: top.total_price,
    penalty: top.penalty, transfers: top.transfers_needed, projectedPoints: top.projected_points };
}

module.exports = { recommendBotTeam, TeamRecommendationError };
