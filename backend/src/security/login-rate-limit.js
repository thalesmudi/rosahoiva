function createLoginRateLimiter({ windowMs = 15 * 60 * 1000, maxByIp = 30, maxByAccount = 8, maxBuckets = 10000, now = Date.now } = {}) {
  const attempts = new Map();
  let checks = 0;

  function sweep(currentTime) {
    for (const [key, bucket] of attempts) {
      if (bucket.resetAt <= currentTime) attempts.delete(key);
    }
  }

  function getBucket(key) {
    let bucket = attempts.get(key);
    if (!bucket || bucket.resetAt <= now()) {
      if (attempts.size >= maxBuckets) return null;
      bucket = { count: 0, resetAt: now() + windowMs };
      attempts.set(key, bucket);
    }
    return bucket;
  }

  function keys(ip, username) {
    const account = String(username || '').trim().toLowerCase().slice(0, 64) || '<missing>';
    return [`ip:${ip || 'unknown'}`, `account:${account}`];
  }

  return {
    check(ip, username) {
      if (++checks % 100 === 0) sweep(now());
      const [ipKey, accountKey] = keys(ip, username);
      const ipBucket = getBucket(ipKey);
      if (!ipBucket) return { limited: true, retryAfter: 60 };
      if (ipBucket.count >= maxByIp) {
        return { limited: true, retryAfter: Math.max(1, Math.ceil((ipBucket.resetAt - now()) / 1000)) };
      }
      const accountBucket = getBucket(accountKey);
      if (!accountBucket) return { limited: true, retryAfter: 60 };
      const limited = accountBucket.count >= maxByAccount;
      return {
        limited,
        retryAfter: Math.max(1, Math.ceil((accountBucket.resetAt - now()) / 1000))
      };
    },
    recordFailure(ip, username) {
      for (const key of keys(ip, username)) {
        const bucket = getBucket(key);
        if (bucket) bucket.count += 1;
      }
    },
    clearAccount(username) {
      attempts.delete(`account:${String(username || '').trim().toLowerCase().slice(0, 64) || '<missing>'}`);
    }
  };
}

module.exports = { createLoginRateLimiter };
