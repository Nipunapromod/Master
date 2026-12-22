/* ============================================================================
   A/L Mastermind: runtime configuration
   Edit this file to point the app at your own backend.
   The Supabase anon key is public by design: Row Level Security (see supabase/rls.sql)
   is what protects each student's data.
   ============================================================================ */

window.APP_CONFIG = Object.freeze({
    appName: 'A/L Mastermind',
    version: '9.1.0',
    supabaseUrl: 'https://bvnawbslzifctckurzjk.supabase.co',
    supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJ2bmF3YnNsemlmY3Rja3VyemprIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ0NzU4MzAsImV4cCI6MjEwMDA1MTgzMH0.YGZi3_wHdzHxoQi8KaPlnjQ0NJ7fESi5rGg3MT5gN3U',
    // Gemini models are tried in this order; the first one that answers is used for the session.
    geminiModels: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'],
    // Optional: URL of a server-side Gemini proxy. When set, students do not need their own key.
    geminiProxyUrl: ''
});
