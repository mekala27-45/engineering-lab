import java.io.*;
import java.math.*;
import java.util.*;

// Independent decimal reference for the audit workload's valid rows.
// Input is tab-separated, one version per row, with one run per process.
class Oracle {
    record Event(int revision, String day, String team, String model,
                 long input, long cached, long output, boolean removed) {}
    public static void main(String[] args) throws Exception {
        var reader = new BufferedReader(new InputStreamReader(System.in));
        var current = new HashMap<String,Event>();
        for (String line; (line = reader.readLine()) != null;) {
            String[] f = line.split("\t");
            var e = new Event(Integer.parseInt(f[1]), f[2], f[3], f[4],
                Long.parseLong(f[5]), Long.parseLong(f[6]), Long.parseLong(f[7]),
                Boolean.parseBoolean(f[8]));
            current.merge(f[0], e, (x,y) -> x.revision() > y.revision() ? x : y);
        }
        var groups = new TreeMap<String,BigDecimal>();
        for (Event e : current.values()) {
            if (e.removed()) continue;
            boolean late = java.time.LocalDate.parse(e.day()).getDayOfMonth() >= 16;
            String prefix = e.team()+"/"+e.model()+"/"+(late?1:0)+"/";
            BigDecimal base = new BigDecimal(e.model().equals("swift") ? "2" : "4");
            if (late) base = base.multiply(new BigDecimal("0.80"));
            var amounts = Map.of("input", e.input()-e.cached(), "cache",e.cached(),"output",e.output());
            for (var entry : amounts.entrySet()) {
                if (entry.getValue() == 0) continue;
                BigDecimal weight = switch(entry.getKey()) {
                    case "cache" -> new BigDecimal("0.25");
                    case "output" -> new BigDecimal("4");
                    default -> BigDecimal.ONE;
                };
                BigDecimal usd = base.multiply(weight).multiply(BigDecimal.valueOf(entry.getValue(),6));
                groups.merge(prefix+entry.getKey(),usd,BigDecimal::add);
            }
        }
        groups.forEach((key,usd) -> System.out.println(key+"\t"+usd.setScale(2,RoundingMode.HALF_UP).movePointRight(2).longValueExact()));
    }
}
