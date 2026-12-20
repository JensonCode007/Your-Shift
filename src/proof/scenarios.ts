// Trusted arithmetic fixtures only. Generated code stays inside the verifier.
const rules = [
  {
    name: 'Pagination', parameter: 'page size',
    original: (n:number, size:number) => Math.floor(n / size) + 1,
    fixed: (n:number, size:number) => Math.ceil(n / size),
    example: (k:number) => {
      const size = 5 * k;
      return {parameter:size, input:size * k, expected:[k,k,k+1]};
    }
  },
  {
    name: 'Access expiry', parameter: 'expiry second',
    original: (now:number, end:number) => now <= end,
    fixed: (now:number, end:number) => now < end,
    example: (k:number) => ({parameter:k*3600, input:k*3600, expected:[true,false,false]})
  },
  {
    name: 'Half refund', parameter: 'divisor',
    original: (cents:number, divisor:number) => Math.floor(cents / divisor),
    fixed: (cents:number, divisor:number) => Math.round(cents / divisor),
    example: (k:number) => ({parameter:2, input:200*k+1, expected:[100*k,100*k+1,100*k+1]})
  }
];

export const scenarioCount = rules.length * 8;

export function checkScenario(index:number) {
  if (!Number.isInteger(index) || index < 0 || index >= scenarioCount) throw new RangeError('Invalid scenario index');
  const rule = rules[index % rules.length];
  const {parameter,input,expected} = rule.example(1 + Math.floor(index / rules.length));
  const samples = expected.map((want,i) => {
    const value = input + i - 1;
    return {value, want, before:rule.original(value,parameter), after:rule.fixed(value,parameter)};
  });
  const verified = samples.every(({want,before,after},i) => after === want && (before !== want) === (i === 1));
  return {index, name:rule.name, setting:rule.parameter, parameter, samples, verified};
}
