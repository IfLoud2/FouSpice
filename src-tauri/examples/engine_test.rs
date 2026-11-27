use fouspice_lib::{engine, init_engine, run_blocking};

fn lines(s: &str) -> Vec<String> {
    s.lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect()
}

fn main() {
    init_engine(&[]);
    let st = engine();
    let _ = st;
    let tran = lines(
        "* rc
        V1 n1 0 DC 0 AC 1 PULSE(0 5 0 1n 1n 0.5m 1m)
        R1 n1 n2 1k
        C1 n2 0 100n
        D1 n2 0 D_1N4148
        .model D_1N4148 D(Is=2.52n Rs=0.568 N=1.752 Cjo=4p M=0.4 tt=20n Bv=100 Ibv=100u)
        .save v(n2) @r1[i] i(v1) @c1[i] @d1[id]
        .tran 1u 5m
        .end",
    );
    for (label, nl) in [
        ("tran", tran.clone()),
        ("ac", tran.iter().map(|l| if l.starts_with(".tran") { ".ac dec 50 10 1meg".to_string() } else { l.clone() }).collect()),
        ("op", tran.iter().filter(|l| !l.starts_with(".save")).map(|l| if l.starts_with(".tran") { ".op".to_string() } else { l.clone() }).collect()),
    ] {
        match run_blocking(nl) {
            Ok(m) => println!(
                "{label}: kind={:?} names={:?} points={} x=[{:.3e},{:.3e}] op={:?} ms={} log={:?}",
                m.kind, m.names, m.points, m.x_min, m.x_max, m.op, m.ms, m.log
            ),
            Err(e) => println!("{label}: ERR {e}"),
        }
    }
    let bad = lines("* bad\nR1 a b 1k\n.tran 1u 1m\n.end");
    println!("bad: {:?}", run_blocking(bad).err());
}
