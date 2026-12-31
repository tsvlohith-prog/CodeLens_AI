import { API_BASE_URL } from '../config';
import { AgentApiError, createAgentApiClient } from './agentApiClient.ts';

const defaultClient = createAgentApiClient({ baseUrl: API_BASE_URL });

export { AgentApiError };
export const fetchAgentStatus = defaultClient.fetchAgentStatus;
export const fetchAgentConnectors = defaultClient.fetchAgentConnectors;
export const investigateRepository = defaultClient.investigateRepository;
