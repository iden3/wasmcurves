import buildBls12377 from "../src/bls12377/build_bls12377.js";
import buildBls12381 from "../src/bls12381/build_bls12381.js";
import { buildProtoboard } from "wasmbuilder";
import { isPrime } from "../src/bigint.js";
import assert from "assert";

describe("Tests for bls12-377", function () {

    const n8q = 48;
    const n8r = 32;

    // The parameter of the curve, and the fields that the BLS12 family defines from it
    const x = 0x8508c00000000001n;
    const r = x**4n - x**2n + 1n;
    const q = ((x - 1n)**2n * r) / 3n + x;

    const mod = (a) => ((a % q) + q) % q;

    // F2 = Fq[u]/(u^2 + 5), computed with BigInt to compare with the wasm
    const f2add = ([a0, a1], [b0, b1]) => [mod(a0 + b0), mod(a1 + b1)];
    const f2mul = ([a0, a1], [b0, b1]) => [mod(a0*b0 - 5n*a1*b1), mod(a0*b1 + a1*b0)];
    const f2eq = (a, b) => a[0] === b[0] && a[1] === b[1];
    function f2pow(a, e) {
        let res = [1n, 0n];
        while (e > 0n) {
            if (e & 1n) res = f2mul(res, a);
            a = f2mul(a, a);
            e >>= 1n;
        }
        return res;
    }
    function f1pow(a, e) {
        let res = 1n;
        while (e > 0n) {
            if (e & 1n) res = mod(res*a);
            a = mod(a*a);
            e >>= 1n;
        }
        return res;
    }

    // Values that are the same in every run
    let seed = 1n;
    function rnd(m) {
        let v = 0n;
        for (let i = 0; i < 7; i++) {
            seed = (seed*6364136223846793005n + 1442695040888963407n) % (1n << 64n);
            v = (v << 64n) | seed;
        }
        return v % m;
    }

    let pb;
    before(async () => {
        pb = await buildProtoboard((module) => {
            buildBls12377(module);
        }, n8q);
    });

    function setF1(p, a) {
        pb.set(p, a);
        pb.f1m_toMontgomery(p, p);
    }
    function getF1(p) {
        const t = pb.alloc(n8q);
        pb.f1m_fromMontgomery(p, t);
        return pb.get(t);
    }
    function setF2(p, a) {
        pb.set(p, a[0]);
        pb.set(p + n8q, a[1]);
        pb.f2m_toMontgomery(p, p);
    }
    function getF2(p) {
        const t = pb.alloc(n8q*2);
        pb.f2m_fromMontgomery(p, t);
        return [pb.get(t), pb.get(t + n8q)];
    }
    // The affine coordinates of a point of G1 and of G2
    function getG1(p) {
        const t = pb.alloc(n8q*3);
        pb.g1m_normalize(p, t);
        return [getF1(t), getF1(t + n8q)];
    }
    function getG2(p) {
        const t = pb.alloc(n8q*6);
        pb.g2m_normalize(p, t);
        return [getF2(t), getF2(t + n8q*2)];
    }
    function allocScalar(s) {
        const p = pb.alloc(n8r);
        pb.set(p, s, n8r);
        return p;
    }

    it("It should have the fields of the curve", async () => {
        assert.equal(q, 0x01ae3a4617c510eac63b05c06ca1493b1a22d9f300f5138f1ef3622fba094800170b5d44300000008508c00000000001n);
        assert.equal(r, 0x12ab655e9a2ca55660b44d1e5c37b00159aa76fed00000010a11800000000001n);
        assert.equal(pb.bls12377.q, q);
        assert.equal(pb.bls12377.r, r);
        assert(isPrime(q));
        assert(isPrime(r));
        // The embedding degree is 12
        assert.equal((q**4n - q**2n + 1n) % r, 0n);
        // This is what makes its square roots different from the ones of bn128 and bls12-381
        assert.equal(q % 4n, 1n);
    });

    it("It should operate in F2 with the non residue -5", async () => {
        const pA = pb.alloc(n8q*2);
        const pB = pb.alloc(n8q*2);
        const pC = pb.alloc(n8q*2);

        for (let i = 0; i < 20; i++) {
            const a = [rnd(q), rnd(q)];
            const b = [rnd(q), rnd(q)];
            setF2(pA, a);
            setF2(pB, b);

            pb.f2m_mul(pA, pB, pC);
            assert(f2eq(getF2(pC), f2mul(a, b)));

            pb.f2m_square(pA, pC);
            assert(f2eq(getF2(pC), f2mul(a, a)));

            pb.f2m_add(pA, pB, pC);
            assert(f2eq(getF2(pC), f2add(a, b)));

            pb.f2m_inverse(pA, pC);
            assert(f2eq(f2mul(getF2(pC), a), [1n, 0n]));
        }
    });

    it("It should do the square root in F1", async () => {
        const pA = pb.alloc(n8q);
        const pR = pb.alloc(n8q);

        let nSquares = 0;
        for (let i = 0; i < 20; i++) {
            const a = (i == 0) ? 0n : rnd(q);
            // Euler's criterion
            const isSquare = (a == 0n) || (f1pow(a, (q - 1n)/2n) == 1n);
            setF1(pA, a);
            assert.equal(pb.f1m_isSquare(pA), isSquare ? 1 : 0);
            if (isSquare) {
                nSquares++;
                pb.f1m_sqrt(pA, pR);
                const root = getF1(pR);
                assert.equal(mod(root*root), a);
            }
        }
        assert(nSquares > 0);
        assert(nSquares < 20);
    });

    it("It should do the square root in F2", async () => {
        const pA = pb.alloc(n8q*2);
        const pR = pb.alloc(n8q*2);

        function check(a) {
            // Euler's criterion in F2
            const isSquare = f2eq(a, [0n, 0n]) || f2eq(f2pow(a, (q*q - 1n)/2n), [1n, 0n]);
            setF2(pA, a);
            assert.equal(pb.f2m_isSquare(pA), isSquare ? 1 : 0);
            if (isSquare) {
                pb.f2m_sqrt(pA, pR);
                const root = getF2(pR);
                assert(f2eq(f2mul(root, root), a), `sqrt of [${a[0]}, ${a[1]}]`);
            }
            return isSquare;
        }

        let nSquares = 0;
        for (let i = 0; i < 20; i++) {
            const a = [rnd(q), rnd(q)];
            if (check(a)) nSquares++;
            assert(check(f2mul(a, a)));
        }
        assert(nSquares > 0);
        assert(nSquares < 20);

        // Every element of Fq is a square in F2: the ones that are a square in Fq, and the ones that are not
        for (let i = 0; i < 20; i++) {
            const a = rnd(q);
            assert(check([a, 0n]));
            assert(check([mod(a*a), 0n]));
            check([0n, a]);
        }
        for (const a of [[0n, 0n], [1n, 0n], [q - 1n, 0n], [q - 5n, 0n], [4n, 0n], [0n, 1n]]) {
            check(a);
        }
    });

    it("It should do the square root in F2 in place", async () => {
        const pA = pb.alloc(n8q*2);

        for (const a of [[rnd(q), rnd(q)], [rnd(q), 0n], [q - 1n, 0n]]) {
            const a2 = f2mul(a, a);
            setF2(pA, a2);
            pb.f2m_sqrt(pA, pA);
            const root = getF2(pA);
            assert(f2eq(f2mul(root, root), a2));
        }
    });

    it("The generator of G1 should be in y^2 = x^3 + 1 and have order r", async () => {
        const pG1 = pb.bls12377.pG1gen;
        const [gx, gy] = getG1(pG1);
        assert.equal(mod(gy*gy), mod(gx*gx*gx + 1n));
        assert(pb.g1m_inCurve(pG1));
        assert(!pb.g1m_isZero(pG1));

        const pRes = pb.alloc(n8q*3);
        pb.g1m_timesScalar(pG1, allocScalar(r), n8r, pRes);
        assert(pb.g1m_isZero(pRes));

        pb.g1m_timesScalar(pG1, allocScalar(r + 1n), n8r, pRes);
        assert(pb.g1m_eq(pRes, pG1));
    });

    it("The generator of G2 should be in y^2 = x^3 + 1/u and have order r", async () => {
        const pG2 = pb.bls12377.pG2gen;

        // 1/u = u/u^2 = -u/5
        const b = [0n, mod(-f1pow(5n, q - 2n))];
        assert(f2eq(f2mul(b, [0n, 1n]), [1n, 0n]));

        const [gx, gy] = getG2(pG2);
        assert(f2eq(f2mul(gy, gy), f2add(f2mul(f2mul(gx, gx), gx), b)));
        assert(pb.g2m_inCurve(pG2));
        assert(!pb.g2m_isZero(pG2));

        const pRes = pb.alloc(n8q*6);
        pb.g2m_timesScalar(pG2, allocScalar(r), n8r, pRes);
        assert(pb.g2m_isZero(pRes));

        pb.g2m_timesScalar(pG2, allocScalar(r + 1n), n8r, pRes);
        assert(pb.g2m_eq(pRes, pG2));
    });

    it("It should add, double and multiply by a scalar in G1 and G2", async () => {
        for (const [G, pGen, size] of [["g1m", pb.bls12377.pG1gen, n8q*3], ["g2m", pb.bls12377.pG2gen, n8q*6]]) {
            const p2 = pb.alloc(size);
            const p3 = pb.alloc(size);
            const pRes = pb.alloc(size);

            pb[G + "_double"](pGen, p2);
            pb[G + "_add"](p2, pGen, p3);
            pb[G + "_timesScalar"](pGen, allocScalar(3n), n8r, pRes);
            assert(pb[G + "_eq"](p3, pRes));
            assert(pb[G + "_inCurve"](pRes));

            // (a + b)*G == a*G + b*G
            const a = rnd(r);
            const b = rnd(r);
            const pA = pb.alloc(size);
            const pB = pb.alloc(size);
            pb[G + "_timesScalar"](pGen, allocScalar(a), n8r, pA);
            pb[G + "_timesScalar"](pGen, allocScalar(b), n8r, pB);
            pb[G + "_add"](pA, pB, pA);
            pb[G + "_timesScalar"](pGen, allocScalar((a + b) % r), n8r, pRes);
            assert(pb[G + "_eq"](pA, pRes));

            // a*G - a*G == 0
            pb[G + "_timesScalar"](pGen, allocScalar(a), n8r, pA);
            pb[G + "_neg"](pA, pB);
            pb[G + "_add"](pA, pB, pRes);
            assert(pb[G + "_isZero"](pRes));
        }
    });

    it("The pairing should be bilinear and not degenerate", async () => {
        const pG1 = pb.bls12377.pG1gen;
        const pG2 = pb.bls12377.pG2gen;

        const a = rnd(r);
        const b = rnd(r);

        const pAG1 = pb.alloc(n8q*3);
        const pBG2 = pb.alloc(n8q*6);
        const pABG1 = pb.alloc(n8q*3);
        const pABG2 = pb.alloc(n8q*6);
        pb.g1m_timesScalar(pG1, allocScalar(a), n8r, pAG1);
        pb.g2m_timesScalar(pG2, allocScalar(b), n8r, pBG2);
        pb.g1m_timesScalar(pG1, allocScalar((a*b) % r), n8r, pABG1);
        pb.g2m_timesScalar(pG2, allocScalar((a*b) % r), n8r, pABG2);

        const pE = pb.alloc(n8q*12);
        const pE1 = pb.alloc(n8q*12);
        const pE2 = pb.alloc(n8q*12);
        const pE3 = pb.alloc(n8q*12);
        const pE4 = pb.alloc(n8q*12);

        // e(G1, G2) is not one, and its order is r
        pb.bls12377_pairing(pG1, pG2, pE);
        assert(!pb.ftm_isOne(pE));
        pb.ftm_exp(pE, allocScalar(r), n8r, pE1);
        assert(pb.ftm_isOne(pE1));

        // e(a*G1, b*G2) == e(G1, G2)^(a*b) == e(a*b*G1, G2) == e(G1, a*b*G2)
        pb.bls12377_pairing(pAG1, pBG2, pE1);
        pb.ftm_exp(pE, allocScalar((a*b) % r), n8r, pE2);
        pb.bls12377_pairing(pABG1, pG2, pE3);
        pb.bls12377_pairing(pG1, pABG2, pE4);
        assert(pb.ftm_eq(pE1, pE2));
        assert(pb.ftm_eq(pE1, pE3));
        assert(pb.ftm_eq(pE1, pE4));

        // The steps of the pairing, one by one
        const pPreP = pb.alloc(pb.bls12377.prePSize);
        const pPreQ = pb.alloc(pb.bls12377.preQSize);
        pb.bls12377_prepareG1(pAG1, pPreP);
        pb.bls12377_prepareG2(pBG2, pPreQ);
        pb.bls12377_millerLoop(pPreP, pPreQ, pE3);
        pb.bls12377_finalExponentiation(pE3, pE4);
        assert(pb.ftm_eq(pE1, pE4));
    });

    it("The Frobenius maps of F12 should be the powers of q", async () => {
        const pA = pb.alloc(n8q*12);
        const pR1 = pb.alloc(n8q*12);
        const pR2 = pb.alloc(n8q*12);
        for (let i = 0; i < 12; i++) pb.set(pA + i*n8q, rnd(q));
        pb.ftm_toMontgomery(pA, pA);

        for (let n = 0; n < 10; n++) {
            const e = q**BigInt(n);
            const nBytes = Math.ceil(e.toString(16).length/8)*4;
            const pE = pb.alloc(nBytes);
            pb.set(pE, e, nBytes);
            pb.ftm_exp(pA, pE, nBytes, pR1);
            pb["ftm_frobeniusMap" + n](pA, pR2);
            assert(pb.ftm_eq(pR1, pR2), `frobeniusMap${n}`);
        }

        // The one that the final exponentiation starts with is the conjugation
        pb.ftm_conjugate(pA, pR1);
        pb.ftm_frobeniusMap6(pA, pR2);
        assert(pb.ftm_eq(pR1, pR2));
    });

    it("The final exponentiation should be the power (q^12 - 1)/r, three times", async () => {
        const pA = pb.alloc(n8q*12);
        const pR1 = pb.alloc(n8q*12);
        const pR2 = pb.alloc(n8q*12);
        for (let i = 0; i < 12; i++) pb.set(pA + i*n8q, rnd(q));
        pb.ftm_toMontgomery(pA, pA);

        const e = 3n*(q**12n - 1n)/r;
        const nBytes = Math.ceil(e.toString(16).length/8)*4;
        const pE = pb.alloc(nBytes);
        pb.set(pE, e, nBytes);
        pb.ftm_exp(pA, pE, nBytes, pR1);
        pb.bls12377_finalExponentiation(pA, pR2);
        assert(pb.ftm_eq(pR1, pR2));
        assert(!pb.ftm_isOne(pR2));
    });

    it("It should tell the points of G1 and G2 from the other points of their curves", async () => {
        assert.equal(pb.g1m_inGroupAffine(pb.bls12377.pG1gen), 1);
        assert.equal(pb.g2m_inGroupAffine(pb.bls12377.pG2gen), 1);

        // A point of y^2 = x^3 + 1 that is not in G1: the cofactor is big, so almost none is.
        // It does not start in x = 2, because (2, 3) is a point of order 6
        const p1 = pb.alloc(n8q*3);
        let x1 = 9n;
        do {
            x1++;
            setF1(p1, x1);
            setF1(p1 + n8q, mod(x1**3n + 1n));
        } while (!pb.f1m_isSquare(p1 + n8q));
        assert.equal(pb.g1m_inCurveAffine(p1), 0);
        assert.equal(pb.g1m_inGroupAffine(p1), 0);
        pb.f1m_sqrt(p1 + n8q, p1 + n8q);
        assert.equal(pb.g1m_inCurveAffine(p1), 1);
        assert.equal(pb.g1m_inGroupAffine(p1), 0);

        // Multiplied by the cofactor (x - 1)^2/3 it is in G1
        const h = (x - 1n)**2n/3n;
        assert.equal(h*r, q + 1n - (x + 1n));
        const pH = pb.alloc(n8r);
        pb.set(pH, h, n8r);
        pb.g1m_timesScalarAffine(p1, pH, n8r, p1);
        assert.equal(pb.g1m_isZero(p1), 0);
        assert.equal(pb.g1m_inCurve(p1), 1);
        assert.equal(pb.g1m_inGroup(p1), 1);

        // And a point of the twist that is not in G2
        const p2 = pb.alloc(n8q*6);
        const pB = pb.bls12377.pG2b;
        let x2 = 1n;
        do {
            x2++;
            setF2(p2, [x2, 1n]);
            pb.f2m_square(p2, p2 + n8q*2);
            pb.f2m_mul(p2, p2 + n8q*2, p2 + n8q*2);
            pb.f2m_add(p2 + n8q*2, pB, p2 + n8q*2);
        } while (!pb.f2m_isSquare(p2 + n8q*2));
        assert.equal(pb.g2m_inCurveAffine(p2), 0);
        assert.equal(pb.g2m_inGroupAffine(p2), 0);
        pb.f2m_sqrt(p2 + n8q*2, p2 + n8q*2);
        assert.equal(pb.g2m_inCurveAffine(p2), 1);
        assert.equal(pb.g2m_inGroupAffine(p2), 0);
    });

    it("It should check a product of pairings", async () => {
        const pG1 = pb.bls12377.pG1gen;
        const pG2 = pb.bls12377.pG2gen;
        const pOne = pb.bls12377.pOneT;

        const a = rnd(r);
        const pAG1 = pb.alloc(n8q*3);
        const pNegAG2 = pb.alloc(n8q*6);
        pb.g1m_timesScalar(pG1, allocScalar(a), n8r, pAG1);
        pb.g2m_timesScalar(pG2, allocScalar(a), n8r, pNegAG2);
        pb.g2m_neg(pNegAG2, pNegAG2);

        // e(a*G1, G2) * e(G1, -a*G2) == 1
        assert(pb.bls12377_pairingEq2(pAG1, pG2, pG1, pNegAG2, pOne));
        // e(a*G1, G2) * e(G1, G2) != 1
        assert(!pb.bls12377_pairingEq2(pAG1, pG2, pG1, pG2, pOne));
    });

    it("It should do a multiexp in G1 and G2", async () => {
        const N = 40;
        for (const [G, pGen, size] of [["g1m", pb.bls12377.pG1gen, n8q*3], ["g2m", pb.bls12377.pG2gen, n8q*6]]) {
            const sAffine = (size/3)*2;
            const pBases = pb.alloc(N*sAffine);
            const pScalars = pb.alloc(N*n8r);
            const pP = pb.alloc(size);
            const pAcc = pb.alloc(size);
            const pRes = pb.alloc(size);

            pb[G + "_zero"](pAcc);
            for (let i = 0; i < N; i++) {
                pb[G + "_timesScalar"](pGen, allocScalar(rnd(r)), n8r, pP);
                pb[G + "_toAffine"](pP, pBases + i*sAffine);
                const s = (i % 7 == 0) ? 0n : rnd(r);
                pb.set(pScalars + i*n8r, s, n8r);
                pb[G + "_timesScalar"](pP, pScalars + i*n8r, n8r, pP);
                pb[G + "_add"](pAcc, pP, pAcc);
            }

            pb[G + "_multiexpAffine"](pBases, pScalars, n8r, N, pRes);
            assert(pb[G + "_eq"](pRes, pAcc));
        }
    });

    it("It should do an FFT and its inverse in Fr", async () => {
        const N = 1 << 8;
        const p = pb.alloc(N*n8r);
        const values = [];
        for (let i = 0; i < N; i++) {
            values.push(rnd(r));
            pb.set(p + i*n8r, values[i], n8r);
        }
        pb.frm_batchToMontgomery(p, N, p);

        pb.frm_fft(p, N);
        pb.frm_ifft(p, N);

        pb.frm_batchFromMontgomery(p, N, p);
        for (let i = 0; i < N; i++) {
            assert.equal(pb.get(p + i*n8r, 1, n8r), values[i]);
        }
    });

    it("It should compress and uncompress the points of G1 and G2", async () => {
        for (const [G, pGen, size] of [["g1m", pb.bls12377.pG1gen, n8q*3], ["g2m", pb.bls12377.pG2gen, n8q*6]]) {
            const sAffine = (size/3)*2;
            const pP = pb.alloc(size);
            const pPa = pb.alloc(sAffine);
            const pPa2 = pb.alloc(sAffine);
            const pPu = pb.alloc(sAffine);
            const pPc = pb.alloc(sAffine/2);

            for (let i = 0; i < 12; i++) {
                const s = (i < 4) ? BigInt(i) : rnd(r);
                pb[G + "_timesScalar"](pGen, allocScalar(s), n8r, pP);
                pb[G + "_toAffine"](pP, pPa);

                pb[G + "_LEMtoU"](pPa, pPu);
                pb[G + "_UtoLEM"](pPu, pPa2);
                assert(pb[G + "_eqAffine"](pPa, pPa2));

                pb[G + "_LEMtoC"](pPa, pPc);
                pb[G + "_CtoLEM"](pPc, pPa2);
                assert(pb[G + "_eqAffine"](pPa, pPa2));
            }
        }
    });

    it("It should have the functions that the module of bls12-381 has", async () => {
        const pb381 = await buildProtoboard((module) => {
            buildBls12381(module);
        }, n8q);

        const functions = (p, prefix) => Object.keys(p)
            .filter((k) => typeof p[k] === "function" && /^(int|f1m|frm|fr|f2m|f6m|ftm|g1m|g2m|pol|qap|bls)/.test(k))
            .map((k) => k.replace(prefix, "curve"))
            .sort();

        const f377 = functions(pb, "bls12377");
        const f381 = functions(pb381, "bls12381");

        assert.deepEqual(f377.filter((f) => !f381.includes(f)), []);
        // The final exponentiation that bls12-381 keeps to compare with the one that it uses
        assert.deepEqual(f381.filter((f) => !f377.includes(f)), ["curve_finalExponentiationOld"]);
    });
});
