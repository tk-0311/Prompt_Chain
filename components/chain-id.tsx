export default function ChainId({ id }: { id: string | null }) {
  return <span className="chain-identity"><span>Chain ID</span>{id ? <code>{id}</code> : <span className="chain-identity-unsaved">Not saved yet</span>}</span>;
}
