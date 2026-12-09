// Every role's season (ledger 0043): what each part of the team does in each
// phase of the build season, and where in the apps it does it. The area keys
// are the IDEA site's lead areas (idea-app `src/lib/robot-build/model.ts`
// AREAS), so a member who leads an area there sees their role first here.
// Drawn from how elite teams run the season (254, 1678, 971, 1323, 649, 604);
// the cited research page is linked from /build.

const SITE = 'https://ideabosco.com'
export const BUILD_SITE = `${SITE}/robot-build`

export const PHASES = [
  { key: 'before', label: 'Before kickoff' },
  { key: 'build', label: 'Build (weeks 1 to 4)' },
  { key: 'integrate', label: 'Integrate and test (weeks 5 and 6)' },
  { key: 'compete', label: 'Competition' },
]

/** A phase the clock is in that has no steps of its own reads as the nearest one that does. */
export const stepsPhase = (phase) => (phase === 'after' ? 'compete' : phase)

const L = (to, label) => ({ to, label, external: to.startsWith('http') })

export const ROLES = [
  {
    key: 'captain', title: 'Captains and management',
    links: [L(BUILD_SITE, 'Robot build'), L('/status-reports', 'Sub-team status'), L('/rosters', 'Event rosters')],
    steps: {
      before: ['Name a lead for every area on Robot build, so nobody waits for an owner on kickoff day.', 'Walk the season plan with the leads and agree on the gates.'],
      build: ['Run a 10 minute standup at the start of every meeting: blockers first.', 'Check Needs attention on Robot build daily and clear the oldest first.', 'Hold each gate on its date. A slipped gate moves the plan, not the goal.'],
      integrate: ['Freeze new mechanisms. Only fixes and tuning from here.', 'Book drive practice every day on robot B.'],
      compete: ['Run the event roster and the role board; nobody holds one role more than two shifts in a row.'],
    },
  },
  {
    key: 'strategy', title: 'Strategy',
    links: [L('/scouting', 'Scouting'), L('/match-sim', 'Match simulator')],
    steps: {
      before: ['Rebuild last season\'s scoring math so the method is ready for the new game.'],
      build: ['Kickoff: score every way to earn points and rank them by points per second.', 'Write the priority list the robot is designed against, in order.', 'Re-check the list against week 1 events once matches are played anywhere.'],
      integrate: ['Run full match strategy on the practice field with the drive team.'],
      compete: ['Build the match plan with every alliance before each match.', 'Run pick list meetings from the pick board each night.'],
    },
  },
  {
    key: 'design', title: 'Design and CAD',
    links: [L(`${SITE}/armory`, 'IDEA Armory'), L(BUILD_SITE, 'Robot build parts')],
    steps: {
      before: ['Check every CAD seat signs into IDEA Armory and has the team library.', 'Keep proven mechanisms ready to drop in: swerve, elevator, intake roller.'],
      build: ['Take part numbers in Armory for every part as it is modeled.', 'Prototype first, then concept review, preliminary review, critical review on the plan dates.', 'Release each part on Robot build once it is checked. A release is what manufacturing builds.'],
      integrate: ['Every CAD change bumps the revision; Robot build flags the parts already made.'],
      compete: ['Keep the spares drawing list current for the pit.'],
    },
  },
  {
    key: 'manufacturing', title: 'Manufacturing',
    links: [L(BUILD_SITE, 'Robot build parts'), L(`${SITE}/make`, 'Make queue'), L('/jobs', 'Jobs')],
    steps: {
      before: ['Stock material and check every machine runs: router, laser, printers, lathe.'],
      build: ['Pick a released part on Robot build, press I\'ll make it, count each piece as it comes off.', 'Laser and router parts go to the Make queue from the part in one press.', 'Make two of everything: one for robot A, one for robot B.'],
      integrate: ['Make spares for every part that broke or wore in testing.'],
      compete: ['Bring the spares kit and a parts list to the pit.'],
    },
  },
  {
    key: 'electrical', title: 'Electrical',
    links: [L('/batteries', 'Batteries'), L(BUILD_SITE, 'Robot build parts')],
    steps: {
      before: ['Test every battery and retire the weak ones.', 'Build a spare electrical board.'],
      build: ['Wire both drive bases in week 1 so programming starts.', 'Label every CAN device and breaker with its ID.'],
      integrate: ['Strain-relieve and inspect every connector; fix anything that browned out in testing.'],
      compete: ['Run the battery log every match; never send a battery the board flags.'],
    },
  },
  {
    key: 'programming', title: 'Programming',
    links: [L('/autos', 'Autos'), L('/robot/matches', 'Match log')],
    steps: {
      before: ['Keep the drive, vision and logging code current on the new season\'s libraries.'],
      build: ['Drive base driving by the end of week 1; mechanisms in simulation before they exist.', 'Write each mechanism against its CAD so it runs the day it is built.'],
      integrate: ['Autos complete and logged on both robots; tune from the match logs.'],
      compete: ['Read the log after every match and fix before the next one.'],
    },
  },
  {
    key: 'drive', title: 'Drive team',
    links: [L('/drivers', 'Drivers'), L('/match-sim', 'Match simulator'), L('/human-player', 'Human player')],
    steps: {
      before: ['Practice in the simulator and on last year\'s robot; the leaderboard picks the drive team.'],
      build: ['Drive robot B the day its drive base runs.', 'Learn the new game\'s rules until the quiz is perfect.'],
      integrate: ['Drive full matches every day; time every cycle.', 'Read the Drive Team Playbook after every robot change.'],
      compete: ['Run the pre-match checklist every match, no skipped steps.'],
    },
  },
  {
    key: 'scouting', title: 'Scouting',
    links: [L('/scouting', 'Scouting'), L('/meet', 'Meet a team')],
    steps: {
      before: ['Practice scouting on last season\'s match videos so every scout is quick and accurate.'],
      build: ['Build the new game\'s scouting fields the week of kickoff.', 'Scout week 1 events from video to learn what the best robots do.'],
      integrate: ['Run a full mock event on video: shifts, pick list, alliance selection.'],
      compete: ['Every robot every match, one scout each; rotate after your shift.'],
    },
  },
  {
    key: 'pit', title: 'Pit crew',
    links: [L('/batteries', 'Batteries'), L('/autos', 'Autos')],
    steps: {
      before: ['Pack the pit kit and check it against the list.'],
      build: ['Learn every mechanism as it is built on robot A.'],
      integrate: ['Practice the fixes that broke in testing until each takes minutes.'],
      compete: ['Pit check before every match; newer members pair with a regular.'],
    },
  },
  {
    key: 'safety', title: 'Safety',
    links: [L('/handbook', 'Handbook'), L('/certifications', 'Certifications')],
    steps: {
      before: ['Every member holds the shop safety certification before kickoff.'],
      build: ['Safety glasses on everyone in the shop, every day.', 'Walk the shop at the end of each meeting.'],
      integrate: ['Check the robot for sharp edges and pinch points.'],
      compete: ['Run the pit safety checklist each morning of the event.'],
    },
  },
  {
    key: 'business', title: 'Business and sponsors',
    links: [L('/updates', 'Updates')],
    steps: {
      before: ['Send sponsor thank-yous and the season plan.'],
      build: ['Post a weekly build update for sponsors and families.'],
      integrate: ['Finish the business plan and the award submissions.'],
      compete: ['Bring sponsors to the events and thank them by name.'],
    },
  },
  {
    key: 'outreach', title: 'Outreach',
    links: [L('/rosters', 'Event rosters')],
    steps: {
      before: ['Log every outreach event with its hours.'],
      build: ['Keep the FLL teams supported through their season.'],
      integrate: ['Collect the season\'s outreach record for the awards.'],
      compete: ['Talk with every team and visitor that comes to the pit.'],
    },
  },
  {
    key: 'media', title: 'Social media',
    links: [L('/no-photo', 'No-photo list')],
    steps: {
      before: ['Check the no-photo list before posting any picture of a member.'],
      build: ['Post the build at least twice a week.'],
      integrate: ['Film the robot reveal.'],
      compete: ['Post every match result and a picture of each day.'],
    },
  },
  {
    key: 'awards', title: 'Awards',
    links: [L('/updates', 'Updates')],
    steps: {
      before: ['Pick the awards to go for and their writers.'],
      build: ['Draft the essays while the build is fresh.'],
      integrate: ['Practice the judges interview with every member who might be asked.'],
      compete: ['Every member can explain the robot and the team in one minute.'],
    },
  },
  {
    key: 'events', title: 'Events and travel',
    links: [L('/trips', 'Trips'), L('/rosters', 'Event rosters'), L('/my-schedule', 'My schedule')],
    steps: {
      before: ['Open the trip sign-ups and the carpool board for both district events.'],
      build: ['Confirm drivers and the family food sign-up.'],
      integrate: ['Lock the event rosters and send everyone their schedule.'],
      compete: ['Run check-in at the venue and the ride board home.'],
    },
  },
]

/** The roles in the order a member reads them: their own lead areas first. */
export function rolesFor(myAreas = []) {
  const mine = new Set(myAreas)
  return [...ROLES].sort((a, b) => Number(mine.has(b.key)) - Number(mine.has(a.key)))
}
