// Marks requests built in-process by Merit's own server code (see internal.js). A WeakSet can't be reached or
// forged from outside: a request that arrives over the network is never in it.
const MARKED = new WeakSet()
export const markInternal = (request) => { MARKED.add(request); return request }
export const isInternal = (request) => MARKED.has(request)
