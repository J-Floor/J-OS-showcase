import { gatedEndpoints } from "./rules/gatedEndpoints.js";
import { noClientTransactions } from "./rules/noClientTransactions.js";
import { noDomainDecisions } from "./rules/noDomainDecisions.js";

// eslint-disable-next-line import-x/no-default-export -- ESLint loads a plugin from its default export.
export default {
	meta: { name: "eslint-plugin-thin-view" },
	rules: {
		"no-client-transactions": noClientTransactions,
		"no-domain-decisions": noDomainDecisions,
		"gated-endpoints": gatedEndpoints,
	},
};
