export function GET() {
  return new Response('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#173c78"/><path d="M15 16h34v8H36v25h-8V24H15z" fill="#fff"/></svg>', {
    headers: { 'Content-Type': 'image/svg+xml' },
  });
}
