const { recommendBotTeam } = require('./botTeamRecommendationService');
const { NAME_TO_CODE_CONSTRUCTORS_MAPPING } = require('../constants');

const lockAt = '2026-12-05T14:00:00.000Z';
const fixture = () => {
  const drivers = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF'].map((code, i) =>
    ({ id: String(i + 1), name: code, code, price: 10, isActive: true }));
  const constructors = ['Mercedes', 'Ferrari'].map((name, i) =>
    ({ id: String(i + 21), name, price: 10, isActive: true }));
  const priceData = { drivers, constructors, matchdayId: 23 };
  const projection = {
    SimulationName: 'Abu Dhabi. Post-FP3.',
    SimulationLastUpdate: '2026-12-05T12:00:00Z',
    Drivers: drivers.map(({ code }, i) =>
      ({ DR: code, expectedPoints: i === 5 ? 50 : i + 1, expectedPriceChange: 0 })),
    Constructors: constructors.map(({ name }) =>
      ({ CN: NAME_TO_CODE_CONSTRUCTORS_MAPPING[name.toLowerCase()], expectedPoints: 10, expectedPriceChange: 0 })),
  };
  const race = {
    season: '2026', round: '23', raceName: 'Abu Dhabi Grand Prix',
    FirstPractice: { date: '2026-12-04', time: '09:30:00Z' },
    Qualifying: { date: '2026-12-05', time: '14:00:00Z' },
  };
  const deps = {
    calendar: async () => ({ MRData: { RaceTable: { season: '2026', Races: [race] } } }),
    simulation: async () => projection,
    prices: async () => priceData,
    clock: () => Date.parse('2026-12-05T13:50:00Z'),
  };
  const current = { drivers: ['1', '2', '3', '4', '5'], constructors: ['21', '22'], boost: '5' };

  return { input: { season: 2026, round: 23, lockAt, budget: 100, transferAllowance: 0,
    current, previous: current }, deps, projection, priceData, race };
};

test('uses Best Teams with the previous-lock baseline and keeps a net-beneficial penalty', async () => {
  const { input, deps } = fixture();
  const result = await recommendBotTeam(input, deps);
  expect(result.lineup.drivers).toEqual(['6', '5', '4', '3', '2']);
  expect(result.lineup.boost).toBe('6');
  expect(result.transfers).toBe(1);
  expect(result.penalty).toBe(10);

  const withUncommittedBaseline = { ...input, current: result.lineup };
  await expect(recommendBotTeam(withUncommittedBaseline, deps)).resolves.toMatchObject({ penalty: 10, transfers: 1 });
});

test('rejects stale simulations and wrong matchday prices', async () => {
  const { input, deps, projection, priceData } = fixture();
  projection.SimulationName = 'Qatar. Post-FP3.';
  await expect(recommendBotTeam(input, deps)).rejects.toMatchObject({ code: 'simulation_not_current' });
  priceData.matchdayId = 22;
  await expect(recommendBotTeam(input, deps)).rejects.toMatchObject({ code: 'race_or_deadline_mismatch' });
});

test('pre-weekend projections may preview but cannot authorize a live save', async () => {
  const { input, deps, projection } = fixture();
  projection.SimulationLastUpdate = '2026-12-01T12:00:00Z';
  await expect(recommendBotTeam(input, deps)).rejects.toMatchObject({ code: 'simulation_not_current' });
  await expect(recommendBotTeam({ ...input, preview: true }, deps)).resolves.toMatchObject({ preview: true });
});

test('uses the earliest qualifying lock on sprint weekends', async () => {
  const { input, deps, projection, race } = fixture();
  race.Sprint = { date: '2026-12-05', time: '10:00:00Z' };
  race.SprintQualifying = { date: '2026-12-04', time: '14:00:00Z' };
  projection.SimulationLastUpdate = '2026-12-04T12:00:00Z';
  deps.clock = () => Date.parse('2026-12-04T13:50:00Z');
  const sprintLock = '2026-12-04T14:00:00.000Z';
  await expect(recommendBotTeam({ ...input, lockAt: sprintLock }, deps)).resolves.toMatchObject({ lockAt: sprintLock });
  await expect(recommendBotTeam({ ...input, lockAt: '2026-12-05T10:00:00.000Z' }, deps))
    .rejects.toMatchObject({ code: 'race_or_deadline_mismatch' });
  delete race.SprintQualifying;
  await expect(recommendBotTeam({ ...input, lockAt: sprintLock }, deps))
    .rejects.toMatchObject({ code: 'race_or_deadline_mismatch' });
});
