import React, { useState, useEffect, useMemo } from 'react';
import { 
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine 
} from 'recharts';
import { 
  Upload, Download, FileText, TrendingUp, Users, Calendar, Clock, Info, Settings, Trash2, ArrowUpDown, Save
} from 'lucide-react';

// -----------------------------------------------------------------------------
// REGION 1: DATA IMPORTS
// -----------------------------------------------------------------------------
// These JSON files must exist in your src/ folder. 
// They are the converted versions of your original .pkl files.
import recallData from './recall_curves.json';
import nonRecallData from './non_recall_curves.json';

// -----------------------------------------------------------------------------
// REGION 2: PURE BUSINESS LOGIC (No React Dependencies)
// -----------------------------------------------------------------------------

/**
 * Determines the age bucket for a specific vehicle based on days.
 */
const categorizeAge = (days) => {
  if (days === null || days === undefined || isNaN(days) || days < 0) return 'Dealer Inventory';
  if (days <= 365) return '0-1 Year';
  if (days <= 365 * 3) return '1-3 Years';
  if (days <= 365 * 5) return '3-5 Years';
  return '5+ Years';
};

/**
 * Calculates the completion % (1 - survival) for a given curve at a specific month.
 * Performs simple nearest-neighbor lookup on the curve keys.
 */
const getCompletionRateAtMonth = (curve, month) => {
  if (!curve || Object.keys(curve).length === 0) return 0.0;

  const targetDays = month * 30.44; // Average days per month
  const times = Object.keys(curve).map(Number).sort((a, b) => a - b);
  
  // Find valid time points that have occurred by this target day
  const validTimes = times.filter(t => t <= targetDays);
  
  // If no data point exists before this day, assume 0% completion (100% survival)
  if (validTimes.length === 0) return 0.0;
  
  const maxTime = Math.max(...validTimes);
  const survival = curve[maxTime];
  
  return typeof survival === 'number' ? 1.0 - survival : 0.0;
};

/**
 * Calculates the difference in days between First Sold Date and Launch Date.
 */
const calculateAgeAtLaunch = (firstSoldStr, launchStr) => {
  if (!firstSoldStr) return null;
  const soldDate = new Date(firstSoldStr);
  const launchDate = new Date(launchStr);
  
  if (isNaN(soldDate.getTime()) || isNaN(launchDate.getTime())) return null;
  
  const diffTime = launchDate - soldDate;
  return Math.floor(diffTime / (1000 * 60 * 60 * 24));
};

/**
 * Date utility to project future dates.
 */
const addMonths = (dateStr, months) => {
  const date = new Date(dateStr + 'T12:00:00'); 
  date.setMonth(date.getMonth() + months);
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short' });
};

// -----------------------------------------------------------------------------
// REGION 3: MAIN REACT COMPONENT
// -----------------------------------------------------------------------------

const App = () => {
  
  // --- A. Configuration State (Persistent) ---
  const [taLaunchDate, setTaLaunchDate] = useState(() => {
    return localStorage.getItem('taLaunchDate') || new Date().toISOString().split('T')[0];
  });
  
  // Curves state initialized directly from imported JSONs
  const [recallCurves, setRecallCurves] = useState(recallData);
  const [nonRecallCurves, setNonRecallCurves] = useState(nonRecallData);
  const [usingCustomCurves, setUsingCustomCurves] = useState(true);

  // --- B. Session State (Transient) ---
  const [modelType, setModelType] = useState('Recall'); 
  const [csvData, setCsvData] = useState([]);
  const [fileName, setFileName] = useState("");
  const [activeTab, setActiveTab] = useState('dashboard');
  const [columnDetected, setColumnDetected] = useState("");
  const [loading, setLoading] = useState(false);
  const [sortConfig, setSortConfig] = useState({ key: 'month', direction: 'asc' });

  // --- C. Derived Data State ---
  const [summary, setSummary] = useState({
    counts: {},
    total: 0,
    results: []
  });

  // --- D. Effects ---

  // 1. Persistence Effect
  useEffect(() => {
    localStorage.setItem('taLaunchDate', taLaunchDate);
  }, [taLaunchDate]);

  // 2. Calculation Engine Effect
  // Triggered whenever Data, Model Type, Dates, or Curves change.
  useEffect(() => {
    if (!csvData.length) return;

    const processPredictions = () => {
      const currentCurves = modelType === 'Recall' ? recallCurves : nonRecallCurves;
      
      // 1. Calculate Age Buckets
      const groupCounts = {
        'Dealer Inventory': 0, '0-1 Year': 0, '1-3 Years': 0, '3-5 Years': 0, '5+ Years': 0
      };
      
      let detection = "age_days";

      csvData.forEach(row => {
        let days = 0;
        // Attempt to parse dates if available
        const soldDateVal = row.first_sold_date || row.sold_date || row['first sold date'];
        
        if (soldDateVal) {
          const calculatedDays = calculateAgeAtLaunch(soldDateVal, taLaunchDate);
          if (calculatedDays !== null) {
            days = calculatedDays;
            detection = "first_sold_date";
          } else {
             days = parseInt(row.age_days || row.days || 0);
          }
        } else {
          days = parseInt(row.age_days || row.days || 0);
        }
        
        const group = categorizeAge(days);
        if (groupCounts[group] !== undefined) {
          groupCounts[group]++;
        }
      });

      setColumnDetected(detection);

      // 2. Generate 60-Month Projection
      const results = [];
      const totalVins = csvData.length;

      for (let m = 0; m <= 60; m++) {
        let weightedRate = 0;
        
        Object.entries(groupCounts).forEach(([group, count]) => {
          const curve = currentCurves[group];
          if (curve) {
              const rate = getCompletionRateAtMonth(curve, m);
              weightedRate += (count / totalVins) * rate;
          }
        });

        results.push({
          month: m,
          date: addMonths(taLaunchDate, m),
          monthlyRate: m === 0 ? 0 : weightedRate - (results[m-1]?.accumulationRate || 0),
          accumulationRate: weightedRate,
          accumulatedCount: Math.round(weightedRate * totalVins)
        });
      }

      setSummary({ counts: groupCounts, total: totalVins, results });
    };

    processPredictions();
  }, [csvData, modelType, taLaunchDate, recallCurves, nonRecallCurves]);

  // --- E. Event Handlers ---

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setLoading(true);
    setFileName(file.name);
    
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target.result;
      const lines = text.split('\n');
      if (lines.length < 2) {
        setLoading(false);
        return;
      }

      const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
      const parsedData = lines.slice(1)
        .filter(line => line.trim())
        .map(line => {
          const values = line.split(',');
          const obj = {};
          headers.forEach((h, i) => { if (values[i]) obj[h] = values[i].trim(); });
          return obj;
        });

      setCsvData(parsedData);
      setActiveTab('dashboard'); 
      setLoading(false);
    };
    reader.readAsText(file);
  };

  const handleCurveUpload = (e, type) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const json = JSON.parse(event.target.result);
        if (type === 'recall') setRecallCurves(json);
        if (type === 'non-recall') setNonRecallCurves(json);
        setUsingCustomCurves(true);
      } catch (err) {
        alert("Invalid JSON file.");
      }
    };
    reader.readAsText(file);
  };

  const resetCurves = () => {
    if (confirm("Reset to original embedded curves?")) {
      setRecallCurves(recallData);
      setNonRecallCurves(nonRecallData);
      setUsingCustomCurves(true);
    }
  };

  const exportToCSV = () => {
    if (!summary.results.length) return;
    const headers = "Month,Date,Monthly %,Accumulation %,Accumulated Count\n";
    const rows = summary.results.map(r => 
      `${r.month},${r.date},${(r.monthlyRate * 100).toFixed(4)}%,${(r.accumulationRate * 100).toFixed(4)}%,${r.accumulatedCount}`
    ).join('\n');
    const blob = new Blob([headers + rows], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `prediction_${modelType}_${taLaunchDate}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);
  };

  // --- F. UI Sub-Components & Helpers ---

  const requestSort = (key) => {
    let direction = 'asc';
    if (sortConfig.key === key && sortConfig.direction === 'asc') direction = 'desc';
    setSortConfig({ key, direction });
  };

  const sortedResults = useMemo(() => {
    let items = [...summary.results];
    if (sortConfig.key !== null) {
      items.sort((a, b) => {
        if (a[sortConfig.key] < b[sortConfig.key]) return sortConfig.direction === 'asc' ? -1 : 1;
        if (a[sortConfig.key] > b[sortConfig.key]) return sortConfig.direction === 'asc' ? 1 : -1;
        return 0;
      });
    }
    return items;
  }, [summary.results, sortConfig]);

  const SortIcon = ({ column }) => {
    if (sortConfig.key !== column) return <ArrowUpDown size={14} className="text-slate-300 ml-1 inline" />;
    return <ArrowUpDown size={14} className={`ml-1 inline ${sortConfig.direction === 'asc' ? 'text-blue-600' : 'text-blue-600 rotate-180'}`} />;
  };

  // ---------------------------------------------------------------------------
  // REGION 4: RENDER (JSX)
  // ---------------------------------------------------------------------------
  return (
    <div className="flex h-screen bg-slate-50 text-slate-900 font-sans overflow-hidden">
      
      {/* 4.1 SIDEBAR NAVIGATION */}
      <aside className="w-64 bg-slate-900 text-white flex flex-col shrink-0 overflow-y-auto">
        <div className="p-6 flex items-center gap-3 border-b border-slate-800 shrink-0">
          <TrendingUp className="text-blue-400" />
          <span className="font-bold text-lg tracking-tight">Predictor V3</span>
        </div>
        
        <nav className="flex-1 p-4 space-y-2">
          {['dashboard', 'data', 'config'].map(tab => (
             <button 
               key={tab}
               onClick={() => setActiveTab(tab)} 
               className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg transition capitalize ${activeTab === tab ? 'bg-blue-600' : 'hover:bg-slate-800'}`}
             >
               {tab === 'dashboard' && <Users size={18} />}
               {tab === 'data' && <FileText size={18} />}
               {tab === 'config' && <Settings size={18} />}
               {tab === 'detailed data' ? 'Detailed Data' : tab}
             </button>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-4 shrink-0">
          <div className="bg-slate-800 rounded-lg p-3">
            <p className="text-xs text-slate-400 mb-2 flex items-center gap-1 font-semibold uppercase tracking-wider">
              <Clock size={12} /> TA Launch Date
            </p>
            <input 
              type="date" 
              value={taLaunchDate}
              onChange={(e) => setTaLaunchDate(e.target.value)}
              className="w-full bg-slate-700 border-none rounded text-sm px-2 py-1.5 focus:ring-2 focus:ring-blue-500 text-white outline-none mb-2"
            />
            <p className="text-[10px] text-slate-500 leading-tight">
              Relative age calculation point. Saved automatically.
            </p>
          </div>

          <div className="bg-slate-800 rounded-lg p-3">
            <p className="text-xs text-slate-400 mb-1 font-semibold uppercase tracking-wider">Active Model</p>
            <div className="flex items-center gap-2">
              <div className={`w-2 h-2 rounded-full ${modelType === 'Recall' ? 'bg-green-400' : 'bg-orange-400'}`}></div>
              <span className="text-sm font-medium">{modelType}</span>
            </div>
          </div>
        </div>
      </aside>

      {/* 4.2 MAIN CONTENT AREA */}
      <main className="flex-1 flex flex-col min-w-0">
        
        {/* HEADER TOOLBAR */}
        <header className="bg-white border-b px-6 py-4 flex flex-wrap justify-between items-center gap-4 shrink-0">
          <div className="flex items-center gap-4">
            <div className="flex rounded-lg bg-slate-100 p-1 border">
              <button 
                onClick={() => setModelType('Recall')} 
                className={`px-4 py-1.5 rounded-md text-sm font-medium transition ${modelType === 'Recall' ? 'bg-white shadow-sm text-blue-600' : 'text-slate-500'}`}
              >
                Recall
              </button>
              <button 
                onClick={() => setModelType('Non-Recall')} 
                className={`px-4 py-1.5 rounded-md text-sm font-medium transition ${modelType === 'Non-Recall' ? 'bg-white shadow-sm text-blue-600' : 'text-slate-500'}`}
              >
                Non-Recall
              </button>
            </div>
          </div>

          <div className="flex items-center gap-3">
             {csvData.length > 0 && (
               <span className="text-sm text-slate-500 mr-2 flex items-center gap-1">
                 <FileText size={14}/> {fileName} ({csvData.length.toLocaleString()} VINs)
               </span>
             )}
            <label className={`flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg cursor-pointer transition text-sm font-medium ${loading ? 'opacity-50 cursor-not-allowed' : ''}`}>
              <Upload size={16} /> {csvData.length ? 'Replace CSV' : 'Upload CSV'}
              <input type="file" accept=".csv" className="hidden" onChange={handleFileUpload} disabled={loading} />
            </label>
            {summary.results.length > 0 && (
              <button onClick={exportToCSV} className="flex items-center gap-2 bg-white border border-slate-200 hover:bg-slate-50 px-4 py-2 rounded-lg transition text-sm font-medium shadow-sm">
                <Download size={16} /> Export
              </button>
            )}
          </div>
        </header>

        {/* CONTENT PANELS */}
        <div className="flex-1 overflow-y-auto bg-slate-50 p-6">
          <div className="max-w-7xl mx-auto space-y-6">
            
            {/* A. CONFIG TAB */}
            {activeTab === 'config' && (
              <div className="bg-white p-6 rounded-xl border shadow-sm animate-in fade-in slide-in-from-bottom-2 duration-300">
                <div className="flex justify-between items-start mb-6">
                   <div>
                     <h3 className="font-bold text-lg text-slate-900">Curve Data Configuration</h3>
                     <p className="text-sm text-slate-500">View or update the underlying survival curves.</p>
                   </div>
                   {usingCustomCurves && (
                     <button onClick={resetCurves} className="text-slate-600 hover:text-slate-700 text-sm flex items-center gap-1 border border-slate-200 px-3 py-1.5 rounded bg-slate-50">
                       <Trash2 size={14} /> Reset to Defaults
                     </button>
                   )}
                </div>

                <div className="p-4 bg-green-50 text-green-800 rounded-lg mb-6 flex gap-3 text-sm border border-green-100">
                  <Info className="shrink-0" size={20}/>
                  <div>
                    <p className="font-semibold mb-1">Embedded Data Active</p>
                    <p>The application is currently using the internal curve data files.</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {['Recall', 'Non-Recall'].map(type => (
                    <div key={type} className="border border-slate-200 p-5 rounded-lg bg-slate-50/50">
                      <div className="flex justify-between items-center mb-4">
                        <h4 className="font-semibold text-slate-800">{type} Curves</h4>
                      </div>
                      <input 
                        type="file" 
                        accept=".json" 
                        onChange={(e) => handleCurveUpload(e, type.toLowerCase())}
                        className="block w-full text-sm text-slate-500 file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-semibold file:bg-blue-600 file:text-white hover:file:bg-blue-700 cursor-pointer"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* B. EMPTY STATE */}
            {activeTab !== 'config' && !csvData.length && (
              <div className="flex flex-col items-center justify-center min-h-[50vh] text-center space-y-6 animate-in fade-in zoom-in-95 duration-500">
                <div className="relative">
                  <div className="w-24 h-24 bg-blue-100 text-blue-600 rounded-full flex items-center justify-center animate-pulse">
                    <Upload size={48} />
                  </div>
                </div>
                <div className="max-w-md">
                  <h2 className="text-2xl font-bold text-slate-800 mb-2">Upload Inventory Data</h2>
                  <p className="text-slate-500 mb-6">
                    Upload a CSV file containing a <code className="bg-slate-100 px-1.5 py-0.5 rounded text-slate-700 font-mono text-sm">first_sold_date</code> column.
                  </p>
                </div>
              </div>
            )}

            {/* C. DASHBOARD & DATA CONTENT */}
            {csvData.length > 0 && activeTab !== 'config' && (
              <>
                {columnDetected === "first_sold_date" && (
                  <div className="bg-blue-50 border border-blue-100 px-4 py-3 rounded-lg flex items-center gap-3 text-blue-700 text-sm animate-in slide-in-from-top-2">
                    <Info size={16} className="shrink-0" />
                    <span><strong>Dynamic Aging Active:</strong> Calculating vehicle age based on <code>first_sold_date</code> relative to {taLaunchDate}.</span>
                  </div>
                )}

                {activeTab === 'dashboard' && (
                  <div className="space-y-6 animate-in fade-in duration-300">
                    {/* KPI CARDS */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                      <div className="bg-white p-6 rounded-xl border shadow-sm">
                        <div className="flex items-center gap-3 mb-3">
                          <div className="p-2 bg-blue-50 text-blue-600 rounded-lg"><Users size={20} /></div>
                          <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider">Total Population</h3>
                        </div>
                        <p className="text-3xl font-bold text-slate-900">{summary.total.toLocaleString()}</p>
                      </div>

                      <div className="bg-white p-6 rounded-xl border shadow-sm">
                        <div className="flex items-center gap-3 mb-3">
                          <div className="p-2 bg-green-50 text-green-600 rounded-lg"><Calendar size={20} /></div>
                          <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider">12-Month Target</h3>
                        </div>
                        <div className="flex items-baseline gap-2">
                          <p className="text-3xl font-bold text-slate-900">
                            {((summary.results[12]?.accumulationRate || 0) * 100).toFixed(1)}%
                          </p>
                          <span className="text-sm text-slate-500">completion</span>
                        </div>
                        <p className="text-xs text-slate-400 mt-2">By {summary.results[12]?.date}</p>
                      </div>

                      <div className="bg-white p-6 rounded-xl border shadow-sm">
                        <div className="flex items-center gap-3 mb-3">
                          <div className="p-2 bg-purple-50 text-purple-600 rounded-lg"><TrendingUp size={20} /></div>
                          <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider">60-Month Forecast</h3>
                        </div>
                         <div className="flex items-baseline gap-2">
                          <p className="text-3xl font-bold text-slate-900">
                            {((summary.results[60]?.accumulationRate || 0) * 100).toFixed(1)}%
                          </p>
                          <span className="text-sm text-slate-500">completion</span>
                        </div>
                         <p className="text-xs text-slate-400 mt-2">By {summary.results[60]?.date}</p>
                      </div>
                    </div>

                    {/* CHART & TABLES */}
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                      <div className="lg:col-span-2 bg-white p-6 rounded-xl border shadow-sm">
                        <h3 className="font-bold text-lg mb-6 flex items-center gap-2">Accumulation Projection</h3>
                        <div className="h-[400px]">
                          <ResponsiveContainer width="100%" height="100%">
                            <LineChart data={summary.results} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
                              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                              <XAxis dataKey="month" tickLine={false} axisLine={{ stroke: '#e2e8f0' }} tick={{ fontSize: 12, fill: '#64748b' }} dy={10} />
                              <YAxis tickFormatter={(val) => `${(val * 100).toFixed(0)}%`} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: '#64748b' }} />
                              <Tooltip 
                                formatter={(val, name) => name === 'accumulationRate' ? [`${(val * 100).toFixed(2)}%`, 'Accumulation'] : [val.toLocaleString(), 'Units']}
                                labelFormatter={(label) => summary.results[label] ? `Month ${label} (${summary.results[label].date})` : `Month ${label}`}
                                contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)' }}
                              />
                              <ReferenceLine x={12} stroke="#10b981" strokeDasharray="3 3" label={{ position: 'top', value: '12 MO', fill: '#10b981', fontSize: 10 }} />
                              <Line type="monotone" dataKey="accumulationRate" stroke="#2563eb" strokeWidth={3} dot={false} activeDot={{ r: 6, strokeWidth: 0 }} name="accumulationRate" />
                            </LineChart>
                          </ResponsiveContainer>
                        </div>
                      </div>

                      <div className="space-y-6">
                        <div className="bg-white p-5 rounded-xl border shadow-sm">
                          <h4 className="font-bold text-sm mb-4 text-slate-800">Age Distribution</h4>
                          <div className="space-y-4">
                            {Object.entries(summary.counts).map(([group, count]) => (
                              <div key={group}>
                                <div className="flex justify-between text-sm mb-1">
                                  <span className="text-slate-600">{group}</span>
                                  <span className="font-medium text-slate-900">{count.toLocaleString()}</span>
                                </div>
                                <div className="w-full bg-slate-100 rounded-full h-2">
                                  <div className="bg-blue-500 h-2 rounded-full" style={{ width: `${(count/summary.total)*100}%` }}></div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="bg-white p-5 rounded-xl border shadow-sm">
                          <h4 className="font-bold text-sm mb-4 text-slate-800">Key Milestones</h4>
                          <table className="w-full text-sm">
                            <thead className="bg-slate-50">
                              <tr>
                                <th className="px-3 py-2 text-left text-xs font-semibold text-slate-500 uppercase">Mo</th>
                                <th className="px-3 py-2 text-left text-xs font-semibold text-slate-500 uppercase">Date</th>
                                <th className="px-3 py-2 text-right text-xs font-semibold text-slate-500 uppercase">Rate</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {[12, 24, 36, 48, 60].map(m => {
                                const res = summary.results[m];
                                return (
                                  <tr key={m} className="bg-white">
                                    <td className="px-3 py-2 text-slate-500">{m}</td>
                                    <td className="px-3 py-2 text-slate-600 font-medium">{res?.date}</td>
                                    <td className="px-3 py-2 text-right font-bold text-blue-600">{(res?.accumulationRate * 100).toFixed(1)}%</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* DETAILED DATA TAB */}
                {activeTab === 'data' && (
                  <div className="bg-white rounded-xl border shadow-sm overflow-hidden flex flex-col h-full animate-in fade-in duration-300">
                    <div className="p-4 border-b bg-slate-50 flex justify-between items-center">
                      <h3 className="font-bold text-slate-800">Projection Schedule</h3>
                      <span className="text-xs text-slate-500">Click headers to sort</span>
                    </div>
                    <div className="flex-1 overflow-auto">
                      <table className="w-full text-sm text-left">
                        <thead className="bg-white sticky top-0 z-10 shadow-sm">
                          <tr>
                            {['month', 'date', 'monthlyRate', 'accumulationRate', 'accumulatedCount'].map(key => (
                              <th key={key} className="p-4 font-semibold text-slate-600 cursor-pointer hover:bg-slate-50" onClick={() => requestSort(key)}>
                                {key.replace(/([A-Z])/g, ' $1').replace(/^./, str => str.toUpperCase())} <SortIcon column={key}/>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {sortedResults.map(row => (
                            <tr key={row.month} className="hover:bg-blue-50/50 transition-colors">
                              <td className="p-4 font-medium text-slate-900">M{row.month}</td>
                              <td className="p-4 text-slate-500 font-mono text-xs">{row.date}</td>
                              <td className="p-4 text-slate-600">{(row.monthlyRate * 100).toFixed(2)}%</td>
                              <td className="p-4 font-bold text-blue-600">{(row.accumulationRate * 100).toFixed(2)}%</td>
                              <td className="p-4 text-slate-700">{row.accumulatedCount.toLocaleString()}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};

export default App;