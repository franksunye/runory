// The offline viewer has neither geo-coordinates nor authenticated integrations.
// No map engine, environment-specific client loader or provider is shipped.
export default function dynamic() { return function Unavailable() { return null; }; }
