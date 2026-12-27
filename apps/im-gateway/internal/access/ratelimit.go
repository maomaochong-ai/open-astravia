package access

import (
	"sync"
	"time"
)

const (
	defaultBucketCapacity = 10
	defaultRefillInterval = 3 * time.Second
	defaultMaxBuckets     = 4096
	defaultReplyCooldown  = time.Minute
)

type tokenBucket struct {
	tokens    int
	lastTick  time.Time
	lastSeen  time.Time
	lastReply time.Time
}

type rateLimiter struct {
	mu       sync.Mutex
	buckets  map[string]*tokenBucket
	capacity int
	refill   time.Duration
	maxSize  int
}

func newRateLimiter() *rateLimiter {
	return &rateLimiter{
		buckets:  make(map[string]*tokenBucket),
		capacity: defaultBucketCapacity,
		refill:   defaultRefillInterval,
		maxSize:  defaultMaxBuckets,
	}
}

// Allow consumes one token for key at now. When denied, shouldReply is true at
// most once per minute per key.
func (r *rateLimiter) Allow(key string, now time.Time) (allowed bool, shouldReply bool) {
	r.mu.Lock()
	defer r.mu.Unlock()

	b, ok := r.buckets[key]
	if !ok {
		if len(r.buckets) >= r.maxSize {
			r.evictOldestLocked()
		}
		b = &tokenBucket{
			tokens:   r.capacity,
			lastTick: now,
			lastSeen: now,
		}
		r.buckets[key] = b
	}
	b.lastSeen = now

	if elapsed := now.Sub(b.lastTick); elapsed >= r.refill {
		added := int(elapsed / r.refill)
		b.tokens += added
		if b.tokens > r.capacity {
			b.tokens = r.capacity
		}
		b.lastTick = b.lastTick.Add(time.Duration(added) * r.refill)
	}

	if b.tokens > 0 {
		b.tokens--
		return true, false
	}

	if b.lastReply.IsZero() || now.Sub(b.lastReply) >= defaultReplyCooldown {
		b.lastReply = now
		return false, true
	}
	return false, false
}

func (r *rateLimiter) evictOldestLocked() {
	var oldestKey string
	var oldestTime time.Time
	first := true
	for k, b := range r.buckets {
		if first || b.lastSeen.Before(oldestTime) {
			oldestKey = k
			oldestTime = b.lastSeen
			first = false
		}
	}
	if !first {
		delete(r.buckets, oldestKey)
	}
}
