import { useState, useEffect } from 'react'
import './App.css'

function App() {
  const [tasks, setTasks] = useState(() => {
    const saved = localStorage.getItem('tasks')
    if (saved) {
      try {
        return JSON.parse(saved)
      } catch (e) {
        return []
      }
    }
    return [
      { id: 1, text: 'Pelajari dasar-dasar React', completed: true },
      { id: 2, text: 'Membuat aplikasi Task Checklist', completed: false },
      { id: 3, text: 'Deploy aplikasi ke production', completed: false }
    ]
  })

  const [inputTask, setInputTask] = useState('')
  const [filter, setFilter] = useState('all')

  useEffect(() => {
    localStorage.setItem('tasks', JSON.stringify(tasks))
  }, [tasks])

  const handleAddTask = (e) => {
    e.preventDefault()
    if (!inputTask.trim()) return
    const newTask = {
      id: Date.now(),
      text: inputTask.trim(),
      completed: false
    }
    setTasks([newTask, ...tasks])
    setInputTask('')
  }

  const toggleTask = (id) => {
    setTasks(
      tasks.map((task) =>
        task.id === id ? { ...task, completed: !task.completed } : task
      )
    )
  }

  const deleteTask = (id) => {
    setTasks(tasks.filter((task) => task.id !== id))
  }

  const filteredTasks = tasks.filter((task) => {
    if (filter === 'active') return !task.completed
    if (filter === 'completed') return task.completed
    return true
  })

  const completedCount = tasks.filter((t) => t.completed).length
  const totalCount = tasks.length
  const progressPercentage = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0

  return (
    <div className="task-app">
      <header className="app-header">
        <h1>Task Checklist</h1>
        <p>Kelola daftar tugas harian Anda dengan mudah dan terstruktur.</p>
      </header>

      <div className="stats-card">
        <div className="stats-info">
          <span>Progress Selesai: {completedCount} dari {totalCount} tugas</span>
          <span>{progressPercentage}%</span>
        </div>
        <div className="progress-bar">
          <div className="progress-fill" style={{ width: `${progressPercentage}%` }}></div>
        </div>
      </div>

      <form onSubmit={handleAddTask} className="task-form">
        <input
          type="text"
          value={inputTask}
          onChange={(e) => setInputTask(e.target.value)}
          placeholder="Tambah tugas baru..."
          className="task-input"
        />
        <button type="submit" className="add-btn">
          Tambah
        </button>
      </form>

      <div className="filter-buttons">
        <button
          className={`filter-btn ${filter === 'all' ? 'active' : ''}`}
          onClick={() => setFilter('all')}
        >
          Semua
        </button>
        <button
          className={`filter-btn ${filter === 'active' ? 'active' : ''}`}
          onClick={() => setFilter('active')}
        >
          Belum Selesai
        </button>
        <button
          className={`filter-btn ${filter === 'completed' ? 'active' : ''}`}
          onClick={() => setFilter('completed')}
        >
          Selesai
        </button>
      </div>

      <ul className="task-list">
        {filteredTasks.length === 0 ? (
          <li className="empty-state">Tidak ada tugas yang ditemukan.</li>
        ) : (
          filteredTasks.map((task) => (
            <li key={task.id} className={`task-item ${task.completed ? 'completed' : ''}`}>
              <label className="task-label">
                <input
                  type="checkbox"
                  checked={task.completed}
                  onChange={() => toggleTask(task.id)}
                  className="task-checkbox"
                />
                <span className="task-text">{task.text}</span>
              </label>
              <button
                onClick={() => deleteTask(task.id)}
                className="delete-btn"
                title="Hapus Tugas"
              >
                ✕
              </button>
            </li>
          ))
        )}
      </ul>
    </div>
  )
}

export default App
