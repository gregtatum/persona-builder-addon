export default {
  // artifacts/ holds a staged copy of the extension built by `task screenshot`,
  // which would otherwise be collected as a second copy of every module.
  modulePathIgnorePatterns: ["<rootDir>/artifacts/"],
};
