import { API_BASE_URL } from '../config';
import { AgentApiError, createAgentApiClient } from './agentApiClient.ts';

const defaultClient = createAgentApiClient({ baseUrl: API_BASE_URL });

export { AgentApiError };
export const fetchAgentStatus = defaultClient.fetchAgentStatus;
export const fetchAgentConnectors = defaultClient.fetchAgentConnectors;
export const investigateRepository = defaultClient.investigateRepository;
export const investigatePublicRepository = defaultClient.investigatePublicRepository;
export const fetchInvestigationHistory = defaultClient.fetchInvestigationHistory;
export const fetchInvestigationDetail = defaultClient.fetchInvestigationDetail;
export const fetchGithubAuthStatus = defaultClient.fetchGithubAuthStatus;
