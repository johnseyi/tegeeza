export const overview = {
  title: "Buildings",
  adminIntro: "Set up your buildings, then register tenant companies and their spaces.",
  managerIntro: "Buildings assigned to you.",
  noSetupRole:
    "Your role doesn't include building setup. Features for your role arrive in a later release.",
  noBuildingsAdmin: "No buildings yet",
  noBuildingsAdminHelp: "Add your first building to start setting up floors and spaces.",
  noBuildingsManager: "No buildings are assigned to you yet",
  noBuildingsManagerHelp: "An organisation administrator can assign buildings to you.",
  addBuilding: "Add building",
  checklist: "Setup progress",
  checklistIntro:
    "Finish these steps so occupants can report problems and the right people hear about them.",
  checklistProgress: (done: number, total: number) => `${done} of ${total} steps done`,
  listLabel: "Your buildings",
  floorCount: (n: number) => `${n} ${n === 1 ? "floor" : "floors"}`,
  spaceCount: (n: number) => `${n} ${n === 1 ? "space" : "spaces"}`,
  done: "Done",
  toDo: "To do",
  steps: {
    building: "Add a building",
    structure: "Add floors and spaces",
    tenants: "Register tenant companies",
    occupancy: "Record which tenants occupy which spaces",
    access: "Give building managers access to their buildings",
  },
} as const;
